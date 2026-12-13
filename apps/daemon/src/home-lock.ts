import { Database, SQLiteError } from "bun:sqlite";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { readDaemonFile } from "./daemon-file.ts";

export class HomeLocked extends Schema.TaggedError<HomeLocked, { readonly brand: unique symbol }>()(
  "HomeLocked",
  { message: Schema.String },
) {}

class LockFailed extends Schema.TaggedError<LockFailed, { readonly brand: unique symbol }>()(
  "LockFailed",
  { message: Schema.String, busy: Schema.Boolean },
) {}

const holder = (home: string) =>
  readDaemonFile(home).pipe(
    Effect.map(
      ({ pid }) => `another daemon holds ${home}; the last daemon.json there names pid ${pid}`,
    ),
    Effect.orElseSucceed(() => `another daemon holds ${home}`),
  );

const lockFailed = (error: unknown) =>
  new LockFailed({
    message: error instanceof Error ? error.message : String(error),
    busy: error instanceof SQLiteError && error.code === "SQLITE_BUSY",
  });

const opened = (file: string) =>
  Effect.try({
    try: () => {
      const database = new Database(file, { create: true });
      try {
        database.run("PRAGMA busy_timeout = 0");
        database.run("PRAGMA locking_mode = EXCLUSIVE");
        database.run("BEGIN EXCLUSIVE");
        database.run("COMMIT");
        return database;
      } catch (error) {
        database.close();
        throw error;
      }
    },
    catch: lockFailed,
  });

export const holdHomeLock = (home: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const state = path.join(home, "state");
    yield* fs.makeDirectory(state, { recursive: true });
    const lock = path.join(state, "daemon.lock");
    yield* Effect.acquireRelease(
      opened(lock).pipe(
        Effect.catchIf(
          ({ busy }) => busy,
          () => Effect.flatMap(holder(home), (message) => Effect.fail(new HomeLocked({ message }))),
        ),
      ),
      (database) => Effect.sync(() => database.close()),
    );
    yield* fs.chmod(lock, 0o600);
  });
