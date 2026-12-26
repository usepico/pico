import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import type { PicoToml } from "./pico-toml.ts";
import { type Off, switchedOff } from "./plan.ts";

const decodeManifest = Schema.decodeUnknownEffect(
  Schema.fromJsonString(
    Schema.Struct({
      name: Schema.String,
      exports: Schema.Struct({ ".": Schema.String, "./ui": Schema.optionalKey(Schema.String) }),
    }),
  ),
);

// Each package in the release's plugins/, with its entry modules. git leaves the ignored node_modules
// of a plugin a checkout no longer has, a directory with no package.json. Finder writes a .DS_Store
// file into a directory it opens, and looking for a package.json under a file is a BadResource.
const ownPackages = (release: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const dirs = (yield* fs.readDirectory(`${release}/plugins`)).map(
      (name) => `${release}/plugins/${name}`,
    );
    const packages = yield* Effect.filter(dirs, (dir) =>
      fs
        .exists(`${dir}/package.json`)
        .pipe(Effect.catchReason("PlatformError", "BadResource", () => Effect.succeed(false))),
    );
    return yield* Effect.forEach(packages, (dir) =>
      Effect.gen(function* () {
        const { exports, name } = yield* decodeManifest(
          yield* fs.readFileString(`${dir}/package.json`),
        );
        const ui = exports["./ui"];
        return {
          package: name,
          dir,
          main: `${dir}/${exports["."]}`,
          ui: ui === undefined ? undefined : `${dir}/${ui}`,
        };
      }),
    );
  }).pipe(Effect.orDie);

export interface OwnPlugin {
  readonly package: string;
  readonly dir: string;
  readonly main: string;
  readonly ui: string | undefined;
  // Given when pico.toml turns it off.
  readonly off: Off | undefined;
}

// pico's own plugins, from the source in the release.
export const ownPlugins = (release: string, toml: PicoToml) =>
  Effect.map(ownPackages(release), (packages) =>
    packages.map((plugin): OwnPlugin => ({
      ...plugin,
      off: switchedOff(toml.plugins.get(plugin.package) ?? {}),
    })),
  );
