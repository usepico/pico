import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import type { PicoToml } from "./pico-toml/pico-toml.ts";
import { type Off, problem, switchedOff } from "./plan.ts";

const decodeManifest = Schema.decodeUnknownEffect(
  Schema.fromJsonString(
    Schema.Struct({
      name: Schema.String,
      description: Schema.optionalKey(Schema.Unknown),
      exports: Schema.Struct({ ".": Schema.String, "./ui": Schema.optionalKey(Schema.String) }),
    }),
  ),
);

// The one sentence a package.json gives for a person, or undefined when it gives none.
export const describedAs = (description: unknown): string | undefined =>
  typeof description === "string" && description.trim() !== "" ? description.trim() : undefined;

// Each package in the release's plugins/, with its entry modules. git leaves the ignored node_modules
// of a plugin a checkout no longer has, a directory with no package.json. Finder writes a .DS_Store
// file into a directory it opens, and looking for a package.json under a file is a BadResource.
export const ownPackages = (release: string) =>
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
        const { description, exports, name } = yield* decodeManifest(
          yield* fs.readFileString(`${dir}/package.json`),
        );
        const ui = exports["./ui"];
        return {
          package: name,
          description: describedAs(description),
          dir,
          main: `${dir}/${exports["."]}`,
          ui: ui === undefined ? undefined : `${dir}/${ui}`,
        };
      }),
    );
  }).pipe(Effect.orDie);

export interface OwnPlugin {
  readonly package: string;
  readonly description: string | undefined;
  readonly dir: string;
  readonly main: string;
  readonly ui: string | undefined;
  // Given when pico.toml turns it off.
  readonly off: Off | undefined;
}

// pico's own plugins, from the source in the release.
export const ownPlugins = (
  packages: Effect.Success<ReturnType<typeof ownPackages>>,
  toml: PicoToml,
): ReadonlyArray<OwnPlugin> =>
  packages.map((plugin) => ({
    ...plugin,
    off: switchedOff(toml.plugins.get(plugin.package) ?? {}),
  }));

// pico's own plugins in a restricted start: the preset's, and the rest off with the reason, unimported.
export const restrictedPlugins = (
  packages: Effect.Success<ReturnType<typeof ownPackages>>,
  preset: ReadonlySet<string>,
  reason: string,
): ReadonlyArray<OwnPlugin> =>
  packages.map((plugin) => ({
    ...plugin,
    off: preset.has(plugin.package) ? undefined : problem(reason),
  }));
