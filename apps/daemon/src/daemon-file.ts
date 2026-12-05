import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { DaemonFile, daemonFileIn, readDaemonFile } from "@pico/protocol";

const encoded = Schema.encodeEffect(Schema.fromJsonString(DaemonFile));

export const writeDaemonFile = (home: string, contents: DaemonFile) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const file = daemonFileIn(path, home);
    const suffix = Base64Url.encode(
      yield* SecureRandom.SecureRandom.use((random) => random.randomBytes(8)),
    );
    const temp = path.join(path.dirname(file), `.daemon.json.${suffix}`);
    yield* fs.writeFileString(temp, yield* encoded(contents), { flag: "wx", mode: 0o600 });
    yield* fs.rename(temp, file).pipe(Effect.onError(() => Effect.ignore(fs.remove(temp))));
  });

export const removeDaemonFile = (home: string, token: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const written = yield* readDaemonFile(home);
    if (written.token !== token) return;
    yield* fs.remove(daemonFileIn(path, home));
    yield* Effect.logInfo("removed daemon.json");
  }).pipe(Effect.ignore({ log: true }));
