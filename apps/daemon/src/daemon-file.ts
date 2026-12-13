import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

const DaemonFile = Schema.Struct({
  pid: Schema.Int,
  port: Schema.Int,
  token: Schema.String,
});
type DaemonFile = typeof DaemonFile.Type;

const json = Schema.fromJsonString(DaemonFile);

const daemonFileIn = (path: Path.Path, home: string) => path.join(home, "state", "daemon.json");

export const readDaemonFile = (home: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const text = yield* fs.readFileString(daemonFileIn(yield* Path.Path, home));
    return yield* Schema.decodeEffect(json)(text);
  });

export const writeDaemonFile = (home: string, contents: DaemonFile) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const file = daemonFileIn(path, home);
    const suffix = Base64Url.encode(
      yield* SecureRandom.SecureRandom.use((random) => random.randomBytes(8)),
    );
    const temp = path.join(path.dirname(file), `.daemon.json.${suffix}`);
    yield* fs.writeFileString(temp, yield* Schema.encodeEffect(json)(contents), {
      flag: "wx",
      mode: 0o600,
    });
    yield* fs.chmod(temp, 0o600).pipe(
      Effect.andThen(fs.rename(temp, file)),
      Effect.onError(() => Effect.ignore(fs.remove(temp))),
    );
  });

export const removeDaemonFile = (home: string, token: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const written = yield* readDaemonFile(home);
    if (written.token !== token) return;
    yield* fs.remove(daemonFileIn(yield* Path.Path, home));
  }).pipe(Effect.ignore({ log: true }));
