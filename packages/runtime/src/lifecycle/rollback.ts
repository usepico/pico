import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

const rollbackFileName = "state/rolled-back.json";

export const rollbackFile = (home: string) =>
  Path.Path.useSync((path) => path.join(home, rollbackFileName));

// The text of the record pico-launcher left when it rolled a version back, or none when there is none.
// Two reads that return different text mean a rollback happened in between.
export const rollbackText = (home: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    return yield* fs.readFileString(yield* rollbackFile(home));
  }).pipe(Effect.option);
