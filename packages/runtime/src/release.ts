import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

// The directory pico runs from: the release this file is in, or a checkout.
export const release = Bun.fileURLToPath(new URL("../../..", import.meta.url)).replace(/\/$/u, "");

const decodeRelease = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Struct({ version: Schema.String })),
);

// scripts/release.ts writes release.json; a checkout has none.
export const versionOf = (release: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const file = path.join(release, "release.json");
    if (!(yield* fs.exists(file))) return "dev";
    return (yield* decodeRelease(yield* fs.readFileString(file))).version;
  });
