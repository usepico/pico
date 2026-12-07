import { Database } from "bun:sqlite";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import type * as PlatformError from "effect/PlatformError";
import type * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import type { ApiKeyResolution, ApiKeyResolver, ResolvedApiKey } from "@oh-my-pi/pi-ai/auth-retry";
import { AuthStorage, SqliteAuthCredentialStore } from "@oh-my-pi/pi-ai/auth-storage";

export type Refusal = "NoCredentials" | "Sealed" | "Expired";

export interface Key {
  readonly apiKey: ApiKeyResolver;
  readonly refusal: () => Refusal | undefined;
  readonly sent: () => ReadonlyArray<string>;
}

export interface Credentials {
  readonly file: string;
  readonly key: (
    provider: string,
    options: { readonly sessionId?: string; readonly modelId: string },
  ) => Effect.Effect<Key, string, Scope.Scope>;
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
      exists ? Effect.map(fs.readFile(`${file}-wal`), Option.some) : Effect.succeedNone,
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

// A crash between writing the copy and deleting it would leave omp's logins in pico's data dir.
const clear = (fs: FileSystem.FileSystem, dir: string) =>
  Effect.flatMap(fs.readDirectory(dir), (names) =>
    Effect.forEach(names, (name) => fs.remove(`${dir}/${name}`, { recursive: true, force: true }), {
      discard: true,
    }),
  );

// chmod, readDirectory and writeFile follow a link that stands in the directory's place, out of
// pico's data; lstat and remove act on the link itself.
const ownDir = (fs: FileSystem.FileSystem, dir: string) =>
  Effect.gen(function* () {
    const entry = yield* fs.lstat(dir).pipe(
      Effect.map(Option.some),
      Effect.catchIf(
        (error) => error.reason._tag === "NotFound",
        () => Effect.succeedNone,
      ),
    );
    if (Option.isSome(entry) && entry.value.type !== "Directory") yield* fs.remove(dir);
    yield* fs.makeDirectory(dir, { recursive: true, mode: 0o700 });
    yield* fs.chmod(dir, 0o700);
    yield* clear(fs, dir);
  });

// Bytes 18 and 19 of a WAL database's header mark it as WAL, which a memory database cannot open.
const memoryCopy = (fs: FileSystem.FileSystem, { db, wal }: Bytes, dir: string) =>
  Effect.gen(function* () {
    yield* ownDir(fs, dir);
    const copy = `${dir}/agent.db`;
    yield* fs.writeFile(copy, db, { mode: 0o600 });
    if (Option.isSome(wal)) yield* fs.writeFile(`${copy}-wal`, wal.value, { mode: 0o600 });
    const bytes = yield* Effect.try({
      try: () => {
        const opened = new Database(copy);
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
  () => Promise.reject(new Error("pico/models fetches no usage reports")),
  { preconnect: () => {} },
);

// pi-ai ranks a key from the environment above a stored key that no login wrote, also when it
// rotates; pico takes keys from omp's agent.db alone, so its copy marks each stored key a login's.
const markLogins = (copy: Database) =>
  copy.run(
    `UPDATE auth_credentials SET data = json_set(data, '$.source', 'login')
      WHERE credential_type = 'api_key' AND json_valid(data)`,
  );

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
        throw new Error(`pico/models refreshes no ${provider} login`);
      },
    });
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
  return { apiKey, refusal: () => refusal, sent: () => [...sent] };
};

export const credentials = (
  file: string,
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

    const take = (provider: string) =>
      lock.withPermits(1)(
        Effect.gen(function* () {
          if (!(yield* fs.exists(file)))
            return yield* Effect.fail(
              `the file does not exist; log in to ${provider} with omp, or set authFile in [plugins."pico/models"]`,
            );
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
        }).pipe(
          Effect.mapError(
            (error) =>
              `cannot read the credentials for ${provider} from ${file}: ${typeof error === "string" ? error : error.message}`,
          ),
        ),
      );

    const give = (snapshot: Snapshot) =>
      Effect.sync(() => {
        snapshot.users--;
        retire(snapshot);
      });

    return {
      file,
      key: (provider, options) =>
        Effect.map(Effect.acquireRelease(take(provider), give), (snapshot) =>
          keyOf(snapshot, provider, options),
        ),
    };
  });
