import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { NotRunning } from "./not-running.ts";

export const DaemonFile = Schema.Struct({
  pid: Schema.Int,
  port: Schema.Int,
  token: Schema.String,
  protocolVersion: Schema.Int,
});
export type DaemonFile = typeof DaemonFile.Type;

export const daemonFileIn = (path: Path.Path, home: string) =>
  path.join(path.resolve(home), "state", "daemon.json");

const decoded = Schema.decodeEffect(Schema.fromJsonString(DaemonFile));

export const readDaemonFile = (home: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const file = daemonFileIn(yield* Path.Path, home);
    const text = yield* fs.readFileString(file).pipe(
      Effect.catchIf(
        (error) => error.reason._tag === "NotFound",
        () => Effect.fail(new NotRunning({ reason: { _tag: "NoDaemonFile", file } })),
      ),
    );
    return yield* decoded(text);
  });
