import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import type { Loading } from "./load-plugins.ts";
import type { PicoToml } from "./pico-toml.ts";
import { problem, switchedOff } from "./plan.ts";
import { imported } from "./plugin-module.ts";

const decodeManifest = Schema.decodeUnknownEffect(
  Schema.fromJsonString(
    Schema.Struct({ name: Schema.String, exports: Schema.Struct({ ".": Schema.String }) }),
  ),
);

// Each package in the release's plugins/, with its entry module. git leaves the ignored node_modules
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
        const manifest = yield* decodeManifest(yield* fs.readFileString(`${dir}/package.json`));
        return { package: manifest.name, main: `${dir}/${manifest.exports["."]}` };
      }),
    );
  }).pipe(Effect.orDie);

// How to load each of pico's own plugins from the source in the release, but none that pico.toml turns off.
export const ownPlugins = (release: string, toml: PicoToml) =>
  Effect.map(ownPackages(release), (packages) =>
    packages.map(({ package: pkg, main }): Loading => {
      const switched = switchedOff(toml.plugins.get(pkg) ?? {});
      return {
        package: pkg,
        definition:
          switched === undefined ? Effect.mapError(imported(main), problem) : Effect.fail(switched),
      };
    }),
  );
