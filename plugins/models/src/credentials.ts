import { Database } from "bun:sqlite";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import type * as PlatformError from "effect/PlatformError";
import type * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import type { ApiKeyResolver } from "@oh-my-pi/pi-ai/auth-retry";
import { AuthStorage, SqliteAuthCredentialStore } from "@oh-my-pi/pi-ai/auth-storage";

export type Refusal = "NoCredentials" | "Expired";

export interface Key {
  readonly apiKey: ApiKeyResolver;
  readonly refusal: () => Refusal | undefined;
}

export interface Credentials {
  readonly file: string;
  readonly key: (
    provider: string,
    options: { readonly sessionId?: string; readonly modelId: string },
  ) => Effect.Effect<Key, string>;
}

interface Snapshot {
  readonly stamp: string;
  readonly storage: AuthStorage;
  readonly refreshes: ReadonlyMap<string, number>;
}

const reason = (cause: unknown): string => (cause instanceof Error ? cause.message : String(cause));

const stampOf = (fs: FileSystem.FileSystem, file: string) =>
  Effect.gen(function* () {
    if (!(yield* fs.exists(file))) return undefined;
    const time = (info: FileSystem.File.Info) =>
      Option.match(info.mtime, { onNone: () => 0, onSome: (date) => date.getTime() });
    const main = yield* fs.stat(file);
    if (!(yield* fs.exists(`${file}-wal`))) return `${time(main)}:${main.size}`;
    const wal = yield* fs.stat(`${file}-wal`);
    return `${time(main)}:${main.size}:${time(wal)}:${wal.size}`;
  });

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
      if (salt(before) === salt(wal)) return { db, wal };
    }
    return yield* Effect.fail("omp rewrote it three times while pico read it");
  });

// Bytes 18 and 19 of a WAL database's header mark it as WAL, which a memory database cannot open.
const memoryCopy = (fs: FileSystem.FileSystem, file: string, dir: string) =>
  Effect.gen(function* () {
    const { db, wal } = yield* consistentBytes(fs, file);
    const copy = `${dir}/agent.db`;
    yield* fs.writeFile(copy, db, { mode: 0o600 });
    if (Option.isSome(wal)) yield* fs.writeFile(`${copy}-wal`, wal.value, { mode: 0o600 });
    const bytes = yield* Effect.try({
      try: () => {
        const opened = new Database(copy);
        try {
          return opened.serialize();
        } finally {
          opened.close();
        }
      },
      catch: reason,
    });
    bytes[18] = 1;
    bytes[19] = 1;
    return Database.deserialize(bytes);
  }).pipe(
    Effect.ensuring(
      Effect.ignore(
        Effect.forEach(["", "-wal", "-shm"], (suffix) =>
          fs.remove(`${dir}/agent.db${suffix}`, { force: true }),
        ),
      ),
    ),
  );

const noUsageFetch = Object.assign(
  () => Promise.reject(new Error("pico/models fetches no usage reports")),
  { preconnect: () => {} },
);

const authStorage = (copy: Database) => {
  const refreshes = new Map<string, number>();
  const storage = new AuthStorage(new SqliteAuthCredentialStore(copy), {
    copilotBillingProbe: false,
    usageFetch: noUsageFetch,
    refreshOAuthCredential: async (provider) => {
      refreshes.set(provider, (refreshes.get(provider) ?? 0) + 1);
      throw new Error(`pico/models refreshes no ${provider} login`);
    },
  });
  return { storage, refreshes };
};

export const credentials = (
  file: string,
  dir: string,
): Effect.Effect<Credentials, PlatformError.PlatformError, Scope.Scope | FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    yield* fs.makeDirectory(dir, { recursive: true, mode: 0o700 });
    yield* fs.chmod(dir, 0o700);
    const lock = yield* Semaphore.make(1);
    let current: Snapshot | undefined;
    yield* Effect.addFinalizer(() => Effect.sync(() => current?.storage.close()));

    const snapshot = (provider: string) =>
      lock.withPermits(1)(
        Effect.gen(function* () {
          const stamp = yield* stampOf(fs, file);
          if (stamp === undefined)
            return yield* Effect.fail(
              `the file does not exist; log in to ${provider} with omp, or set authFile in [plugins."pico/models"]`,
            );
          if (current?.stamp === stamp) return current;
          const { storage, refreshes } = authStorage(yield* memoryCopy(fs, file, dir));
          yield* Effect.tryPromise({ try: () => storage.credentials.reload(), catch: reason });
          current?.storage.close();
          current = { stamp, storage, refreshes };
          return current;
        }).pipe(
          Effect.mapError(
            (error) =>
              `cannot read the credentials for ${provider} from ${file}: ${typeof error === "string" ? error : error.message}`,
          ),
        ),
      );

    return {
      file,
      key: (provider, options) =>
        Effect.map(snapshot(provider), ({ storage, refreshes }) => {
          const resolver = storage.keys.resolver(provider, options);
          const refreshesBefore = refreshes.get(provider) ?? 0;
          let found = true;
          const apiKey: ApiKeyResolver = async (context) => {
            const resolved = await resolver(context);
            if (context.error === undefined && resolved === undefined) found = false;
            return resolved;
          };
          return {
            apiKey,
            refusal: () =>
              (refreshes.get(provider) ?? 0) > refreshesBefore
                ? "Expired"
                : found
                  ? undefined
                  : "NoCredentials",
          };
        }),
    };
  });
