import { Database, SQLiteError } from "bun:sqlite";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { attempt } from "./broken.ts";
import { ExitCode, failWith } from "../lifecycle/target.ts";

// SQLite holds an exclusive lock on the file for as long as its connection is open, and the kernel drops it when
// the process dies, so no update leaves a lock behind.
const taken = (file: string) => {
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
};

const isBusy = (error: unknown) => error instanceof SQLiteError && error.code === "SQLITE_BUSY";

const poll = "200 millis";

// Waits for every other update of the home to end, and holds the lock until the scope closes.
export const updateLock = (home: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const state = path.join(home, "state");
    yield* fs.makeDirectory(state, { recursive: true });
    const file = path.join(state, "update.lock");
    let told = false;
    yield* Effect.acquireRelease(
      Effect.gen(function* () {
        while (true) {
          const acquired = yield* attempt(() => taken(file)).pipe(
            Effect.catch(({ cause }) =>
              isBusy(cause)
                ? Effect.undefined
                : failWith(
                    ExitCode.failure,
                    `could not lock ${file}: ${cause instanceof Error ? cause.message : String(cause)}`,
                  ),
            ),
          );
          if (acquired !== undefined) return acquired;
          if (!told) {
            told = true;
            yield* Console.log(`waiting for another update of ${home} to finish`);
          }
          yield* Effect.sleep(poll);
        }
      }),
      (database) => Effect.sync(() => database.close()),
    );
  }).pipe(
    Effect.catchTag("PlatformError", (error) =>
      failWith(ExitCode.failure, `could not create ${home}/state: ${error.message}`),
    ),
  );
