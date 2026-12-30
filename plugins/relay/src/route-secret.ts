import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";

const Key = Schema.String.check(
  Schema.isPattern(/^[\w-]{43}$/u, { expected: "32 bytes as 43 base64url characters" }),
).pipe(Schema.decodeTo(Schema.Uint8ArrayFromBase64Url));

// What the relay knows this pico by: a new one gives a new server id, which no paired device knows.
const RouteSecretFile = Schema.fromJsonString(Schema.Struct({ routeSecret: Key }));

const fileIn = (dir: string) => `${dir}/route-secret.json`;

const write = Effect.fnUntraced(function* (file: string) {
  const fs = yield* FileSystem.FileSystem;
  const routeSecret = yield* SecureRandom.SecureRandom.use((random) => random.randomBytes(32));
  const text = yield* Effect.orDie(Schema.encodeEffect(RouteSecretFile)({ routeSecret }));
  // Always the same name, so a pico that died before the rename leaves one file, which this replaces.
  const temp = `${file}.new`;
  yield* fs.remove(temp, { force: true });
  yield* Effect.scoped(
    Effect.gen(function* () {
      const opened = yield* fs.open(temp, { flag: "wx", mode: 0o600 });
      yield* opened.writeAll(new TextEncoder().encode(text));
      yield* opened.sync;
    }),
  );
  yield* fs.rename(temp, file);
  return routeSecret;
});

const read = (file: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const text = yield* fs.readFileString(file).pipe(
      Effect.catchIf(
        (error) => error.reason._tag === "NotFound",
        () => Effect.undefined,
      ),
      Effect.mapError((error) => `cannot read ${file}: ${error.reason._tag}`),
    );
    if (text === undefined) return undefined;
    // A schema error quotes the file, and with it the secret.
    return yield* Schema.decodeEffect(RouteSecretFile)(text).pipe(
      Effect.map(({ routeSecret }) => routeSecret),
      Effect.mapError(
        () =>
          `${file} is damaged; restore it, or delete it to start over with a new server id, which paired devices do not know until they pair again`,
      ),
    );
  });

// Reads the route secret, and makes one when there is none.
export const loadRouteSecret = (dir: string): Effect.Effect<Uint8Array, string> => {
  const file = fileIn(dir);
  return Effect.flatMap(read(file), (kept) =>
    kept !== undefined
      ? Effect.succeed(kept)
      : write(file).pipe(Effect.mapError((error) => `cannot write ${file}: ${error.reason._tag}`)),
  ).pipe(Effect.provide([BunFileSystem.layer, SecureRandom.layerWebCrypto]));
};
