import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import { generateNoiseKeyPair } from "@usepico/device-channel";
import { Key } from "./offer-link.ts";

// What makes this pico the one its phones paired with: a new one unpairs them all.
const Identity = Schema.fromJsonString(
  Schema.Struct({ publicKey: Key, secretKey: Key, routeSecret: Key }),
);
export type Identity = typeof Identity.Type;

const write = Effect.fnUntraced(function* (file: string) {
  const fs = yield* FileSystem.FileSystem;
  const identity: Identity = {
    ...generateNoiseKeyPair(),
    routeSecret: yield* SecureRandom.SecureRandom.use((random) => random.randomBytes(32)),
  };
  const text = yield* Effect.orDie(Schema.encodeEffect(Identity)(identity));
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
  return identity;
});

const fileIn = (dir: string) => `${dir}/identity.json`;

export const createIdentity = (dir: string): Effect.Effect<Identity, string> =>
  write(fileIn(dir)).pipe(
    Effect.mapError((error) => `cannot write ${fileIn(dir)}: ${error.reason._tag}`),
    Effect.provide([BunFileSystem.layer, SecureRandom.layerWebCrypto]),
  );

// Answers undefined when there is none.
export const readIdentity = (dir: string): Effect.Effect<Identity | undefined, string> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const file = fileIn(dir);
    const text = yield* fs.readFileString(file).pipe(
      Effect.catchIf(
        (error) => error.reason._tag === "NotFound",
        () => Effect.undefined,
      ),
      Effect.mapError((error) => `cannot read ${file}: ${error.reason._tag}`),
    );
    if (text === undefined) return undefined;
    // A schema error quotes the file, and with it the keys.
    return yield* Schema.decodeEffect(Identity)(text).pipe(
      Effect.mapError(
        () =>
          `${file} is damaged; restore it, or delete it to start over with a new key, which unpairs every phone`,
      ),
    );
  }).pipe(Effect.provide(BunFileSystem.layer));
