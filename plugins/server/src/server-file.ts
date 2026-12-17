import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import { Endpoint, readServerFile, serverFileIn } from "./endpoint.ts";
import type { NotRunning } from "./not-running.ts";

export { Endpoint } from "./endpoint.ts";

const json = Schema.fromJsonString(Endpoint);
export { json as endpointJson };

export const readEndpoint = (dataDir: string): Effect.Effect<Endpoint, NotRunning> =>
  readServerFile(dataDir).pipe(Effect.provide(BunFileSystem.layer));

// Writes the endpoint into file for its owner only, through a temporary file in dataDir that is
// renamed into place, so a reader sees the old file or the whole new one.
export const writeEndpointFile = (dataDir: string, file: string, endpoint: Endpoint) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const suffix = Base64Url.encode(
      yield* SecureRandom.SecureRandom.use((random) => random.randomBytes(8)),
    );
    const temp = `${dataDir}/.endpoint.${suffix}`;
    yield* fs.writeFileString(temp, yield* Schema.encodeEffect(json)(endpoint), {
      flag: "wx",
      mode: 0o600,
    });
    yield* fs.chmod(temp, 0o600).pipe(
      Effect.andThen(fs.rename(temp, file)),
      Effect.onError(() => Effect.ignore(fs.remove(temp))),
    );
  }).pipe(Effect.provide([BunFileSystem.layer, SecureRandom.layerWebCrypto]));

export const writeServerFile = (dataDir: string, endpoint: Endpoint) =>
  writeEndpointFile(dataDir, serverFileIn(dataDir), endpoint);

export const removeServerFile = (dataDir: string, endpoint: Endpoint) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const written = yield* readEndpoint(dataDir);
    if (written.token !== endpoint.token || written.port !== endpoint.port) return;
    yield* fs.remove(serverFileIn(dataDir));
  }).pipe(Effect.provide(BunFileSystem.layer), Effect.ignore({ log: true }));
