import { Database } from "bun:sqlite";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import type * as PlatformError from "effect/PlatformError";
import type * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import type { Actions, Uses } from "@usepico/kernel-api";
import type { SettingsApi } from "@usepico/settings/api";
import { providerTypeKey } from "@oh-my-pi/pi-ai/auth/blocks";
import type { ApiKeyResolution, ApiKeyResolver, ResolvedApiKey } from "@oh-my-pi/pi-ai/auth-retry";
import {
  AuthStorage,
  OAUTH_ORG_POLICY_BLOCK_SCOPE,
  SqliteAuthCredentialStore,
} from "@oh-my-pi/pi-ai/auth-storage";
import { getOAuthApiKey } from "@oh-my-pi/pi-ai/registry/oauth";
import { clear, ownDir } from "./copy-dir.ts";

export type Refusal = "NoCredentials" | "Sealed" | "Expired";

export interface Key {
  readonly file: string;
  readonly apiKey: ApiKeyResolver;
  readonly refusal: () => Refusal | undefined;
  readonly sent: () => ReadonlyArray<string>;
}

// The file of the setting authFile, read whenever a call takes its credentials.
export type AuthFile = Effect.Effect<string, string, Actions | Uses<typeof SettingsApi.name>>;

export interface Credentials {
  readonly ready: Effect.Effect<
    ReadonlySet<string>,
    string,
    Actions | Uses<typeof SettingsApi.name>
  >;
  readonly key: (
    provider: string,
    options: { readonly sessionId?: string; readonly modelId: string },
  ) => Effect.Effect<Key, string, Scope.Scope | Actions | Uses<typeof SettingsApi.name>>;
}

interface Snapshot {
  readonly digest: string;
  readonly storage: AuthStorage;
  readonly refreshes: Map<string, number>;
  readonly sealed: (provider: string) => boolean;
  users: number;
  latest: boolean;
}

interface Bytes {
  readonly db: Uint8Array;
  readonly wal: Option.Option<Uint8Array>;
}

const reason = (cause: unknown): string => (cause instanceof Error ? cause.message : String(cause));

// Even a read-only SQLite connection writes the -shm file of a WAL database, so pico reads omp's
// files as bytes and lets SQLite recover a copy. A checkpoint that restarts the WAL while pico
// reads changes the WAL's salt, header bytes 16 to 23; pico then reads again.
const consistentBytes = (fs: FileSystem.FileSystem, file: string) =>
  Effect.gen(function* () {
    const walOf = Effect.flatMap(fs.exists(`${file}-wal`), (exists) =>
      exists ? Effect.asSome(fs.readFile(`${file}-wal`)) : Effect.succeedNone,
    );
    const salt = Option.match({
      onNone: () => "none",
      onSome: (wal: Uint8Array) => wal.subarray(16, 24).join(","),
    });
    for (let attempt = 0; attempt < 3; attempt++) {
      const before = yield* walOf;
      const db = yield* fs.readFile(file);
      const wal = yield* walOf;
      if (salt(before) === salt(wal)) return { db, wal } satisfies Bytes;
    }
    return yield* Effect.fail("omp rewrote it three times while pico read it");
  });

// omp can rewrite a credential in place and leave the file's size and times as they were, so pico
// compares the bytes.
const digestOf = ({ db, wal }: Bytes): string =>
  [db, ...Option.toArray(wal)].map((bytes) => Bun.hash(bytes).toString(36)).join(":");

// Bytes 18 and 19 of a WAL database's header mark it as WAL, which a memory database cannot open.
const memoryCopy = (fs: FileSystem.FileSystem, { db, wal }: Bytes, dir: string) =>
  Effect.gen(function* () {
    yield* ownDir(fs, dir);
    const copy = `${dir}/agent.db`;
    yield* fs.writeFile(copy, db, { mode: 0o600 });
    // A read-only connection opens a WAL database only when its -wal file exists.
    const walBytes = Option.getOrElse(wal, () => new Uint8Array());
    yield* fs.writeFile(`${copy}-wal`, walBytes, { mode: 0o600 });
    const bytes = yield* Effect.try({
      try: () => {
        const opened = new Database(copy, { readonly: true });
        try {
          // serialize() reports a file that is not SQLite as "Out of memory"; a query names it.
          opened.query("SELECT count(*) FROM sqlite_schema").get();
          return opened.serialize();
        } finally {
          opened.close();
        }
      },
      catch: reason,
    });
    bytes[18] = 1;
    bytes[19] = 1;
    return yield* Effect.try({ try: () => Database.deserialize(bytes), catch: reason });
  }).pipe(Effect.ensuring(Effect.ignore(clear(fs, dir))));

const noUsageFetch = Object.assign(
  () => Promise.reject(new Error("pico/pi-providers fetches no usage reports")),
  { preconnect: () => {} },
);

// pi-ai ranks a key from the environment above a stored key that no login wrote, also when it
// rotates; pico takes keys from omp's agent.db alone, so its copy marks each stored key a login's.
const markLogins = (copy: Database) =>
  copy.run(
    `UPDATE auth_credentials SET data = json_set(data, '$.source', 'login')
      WHERE credential_type = 'api_key' AND json_valid(data)`,
  );

// A blank key or access token is no credential: pi-ai would resolve it to "" and send a request
// with it. SQLite's trim strips only spaces, so JavaScript's trim decides. A row whose data is not
// JSON, or that omp sealed, stays for pi-ai to skip as it does.
const dropBlank = (copy: Database) => {
  const blank = (data: string, field: string) => {
    try {
      const value: unknown = JSON.parse(data)?.[field];
      return typeof value === "string" && value.trim() === "";
    } catch {
      return false;
    }
  };
  const rows = copy
    .query<{ id: number; credential_type: string; data: string }, []>(
      "SELECT id, credential_type, data FROM auth_credentials WHERE salt IS NULL AND json_valid(data)",
    )
    .all();
  const drop = copy.query("DELETE FROM auth_credentials WHERE id = ?");
  for (const { id, credential_type, data } of rows)
    if (blank(data, credential_type === "api_key" ? "key" : "access")) drop.run(id);
};

// pi-ai skips a row omp sealed with the key it keeps in the system keychain, which pico does not read.
const sealedIn = (copy: Database) => {
  const query = copy.query<{ found: number }, [string]>(
    "SELECT 1 AS found FROM auth_credentials WHERE provider = ? AND salt IS NOT NULL LIMIT 1",
  );
  return (provider: string) => query.get(provider) !== null;
};

const opened = async (copy: Database) => {
  try {
    const refreshes = new Map<string, number>();
    const storage = new AuthStorage(new SqliteAuthCredentialStore(copy), {
      copilotBillingProbe: false,
      usageFetch: noUsageFetch,
      // A stored key is the key itself, never the name of an environment variable to read.
      configValueResolver: async (config) => config,
      refreshOAuthCredential: async (provider) => {
        refreshes.set(provider, (refreshes.get(provider) ?? 0) + 1);
        throw new Error(`pico/pi-providers refreshes no ${provider} login`);
      },
    });
    dropBlank(copy);
    markLogins(copy);
    await storage.credentials.reload();
    return { storage, refreshes, sealed: sealedIn(copy) };
  } catch (error) {
    copy.close();
    throw error;
  }
};

const stored = (resolved: ApiKeyResolution): ResolvedApiKey | undefined =>
  typeof resolved === "object" && resolved.credentialId !== undefined ? resolved : undefined;

// A refused renewal counts against the call whose resolve asked for it and found no other key, so
// a call that fails for another reason keeps its own failure.
const keyOf = (
  { storage, refreshes, sealed }: Snapshot,
  file: string,
  provider: string,
  options: { readonly sessionId?: string; readonly modelId: string },
): Key => {
  const resolver = storage.keys.resolver(provider, options);
  const sent = new Set<string>();
  let refusal: Refusal | undefined;
  const apiKey: ApiKeyResolver = async (context) => {
    const before = refreshes.get(provider) ?? 0;
    const resolved = await Promise.resolve(resolver(context)).catch(() => undefined);
    const key = stored(resolved);
    if (key === undefined) {
      if ((refreshes.get(provider) ?? 0) > before) refusal = "Expired";
      else if (context.error === undefined) refusal = sealed(provider) ? "Sealed" : "NoCredentials";
      throw new Error(`no stored credentials for ${provider}`);
    }
    sent.add(key.apiKey);
    return key;
  };
  return { file, apiKey, refusal: () => refusal, sent: () => [...sent] };
};

// pi-ai's resolver renews an expired login and rotates among keys as it answers, so this reads the
// rows the resolver picks from. getOAuthApiKey builds the resolver's key for a login, sends nothing,
// and refuses an expired login.
const readyIn = async ({ storage }: Snapshot): Promise<ReadonlySet<string>> => {
  const rows = storage.credentials.list();
  const refusals = storage.blocks
    .list(rows.map(({ id }) => id))
    .filter(({ blockScope }) => blockScope === OAUTH_ORG_POLICY_BLOCK_SCOPE);
  const ready = new Set<string>();
  for (const { id, provider, credential } of rows) {
    const refused = refusals.some(
      ({ credentialId, providerKey }) =>
        credentialId === id && providerKey === providerTypeKey(provider, "oauth"),
    );
    if (credential.type === "oauth" && refused) continue;
    const key =
      credential.type === "api_key"
        ? credential.key
        : await getOAuthApiKey(provider, { [provider]: credential }).then(
            (found) => found?.apiKey,
            () => undefined,
          );
    if (key !== undefined) ready.add(provider);
  }
  return ready;
};

const missing = "the file does not exist";

export const credentials = (
  authFile: AuthFile,
  dir: string,
): Effect.Effect<Credentials, PlatformError.PlatformError, Scope.Scope | FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    yield* ownDir(fs, dir);
    const lock = yield* Semaphore.make(1);
    let latest: Snapshot | undefined;
    yield* Effect.addFinalizer(() => Effect.sync(() => latest?.storage.close()));

    // A call keeps the storage it started with: pi-ai asks it again after a 401.
    const retire = (snapshot: Snapshot) => {
      if (!snapshot.latest && snapshot.users === 0) snapshot.storage.close();
    };

    const take = (file: string) =>
      lock.withPermits(1)(
        Effect.gen(function* () {
          if (!(yield* fs.exists(file))) return yield* Effect.fail(missing);
          const bytes = yield* consistentBytes(fs, file);
          const digest = digestOf(bytes);
          if (latest?.digest !== digest) {
            const copy = yield* memoryCopy(fs, bytes, dir);
            const made = yield* Effect.tryPromise({ try: () => opened(copy), catch: reason });
            const replaced = latest;
            latest = { digest, ...made, users: 0, latest: true };
            if (replaced !== undefined) {
              replaced.latest = false;
              retire(replaced);
            }
          }
          latest.users++;
          return latest;
        }).pipe(Effect.mapError((error) => (typeof error === "string" ? error : error.message))),
      );

    const give = (snapshot: Snapshot) =>
      Effect.sync(() => {
        snapshot.users--;
        retire(snapshot);
      });

    return {
      ready: Effect.flatMap(authFile, (file) =>
        Effect.acquireUseRelease(
          take(file),
          (snapshot) => Effect.tryPromise({ try: () => readyIn(snapshot), catch: reason }),
          give,
        ),
      ),
      key: (provider, options) =>
        Effect.flatMap(authFile, (file) =>
          Effect.acquireRelease(take(file), give).pipe(
            Effect.map((snapshot) => keyOf(snapshot, file, provider, options)),
            Effect.mapError(
              (error) =>
                `cannot read the credentials for ${provider} from ${file}: ${error}${error === missing ? `; log in to ${provider} with omp, or set pico/pi-providers/authFile, the path of a login file, in pico's settings` : ""}`,
            ),
          ),
        ),
    };
  });
