import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import {
  type Endpoint,
  Endpoint as EndpointSchema,
  readServerFile,
  serverFileIn,
} from "./endpoint.ts";
import type { NotRunning } from "./not-running.ts";

export { Endpoint } from "./endpoint.ts";

const json = Schema.fromJsonString(EndpointSchema);

export const readEndpoint = (dataDir: string): Effect.Effect<Endpoint, NotRunning> =>
  readServerFile(dataDir).pipe(Effect.provide(BunFileSystem.layer));

export const writeServerFile = (dataDir: string, endpoint: Endpoint) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const file = serverFileIn(dataDir);
    const suffix = Base64Url.encode(
      yield* SecureRandom.SecureRandom.use((random) => random.randomBytes(8)),
    );
    const temp = `${dataDir}/.server.json.${suffix}`;
    yield* fs.writeFileString(temp, yield* Schema.encodeEffect(json)(endpoint), {
      flag: "wx",
      mode: 0o600,
    });
    yield* fs.chmod(temp, 0o600).pipe(
      Effect.andThen(fs.rename(temp, file)),
      Effect.onError(() => Effect.ignore(fs.remove(temp))),
    );
  }).pipe(Effect.provide([BunFileSystem.layer, SecureRandom.layerWebCrypto]));

export const removeServerFile = (dataDir: string, token: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const written = yield* readEndpoint(dataDir);
    if (written.token !== token) return;
    yield* fs.remove(serverFileIn(dataDir));
  }).pipe(Effect.provide(BunFileSystem.layer), Effect.ignore({ log: true }));
