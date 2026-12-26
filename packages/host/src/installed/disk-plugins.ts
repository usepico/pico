import * as Effect from "effect/Effect";
import { isPackageName } from "../package-name.ts";
import type { PicoToml } from "../pico-toml.ts";
import { problem, switchedOff } from "../plan.ts";
import { imported } from "../plugin-module.ts";
import { located, versionNameError } from "./located.ts";
import type { Installed } from "./plugins-json.ts";

// How to load every plugin plugins.json installs. None takes the package of one of pico's own or of a
// folder in user/plugins/.
export const diskPlugins = (options: {
  readonly home: string;
  readonly installed: Installed;
  readonly ownPackages: ReadonlySet<string>;
  readonly userFolders: ReadonlyMap<string, string>;
  readonly toml: PicoToml;
}) => {
  const load = (pkg: string, version: string) =>
    Effect.gen(function* () {
      const fail = (reason: string) => Effect.fail(problem(reason));
      const notLoaded = (why: string) =>
        fail(
          `${options.home}/plugins/${pkg}/${version} is not loaded: the package name ${pkg} is ${why}`,
        );
      if (!isPackageName(pkg)) return yield* fail(`"${pkg}" is not a valid npm package name`);
      const badVersion = versionNameError(version);
      if (badVersion !== undefined)
        return yield* fail(`"${version}" is not a version name: ${badVersion}`);
      if (options.ownPackages.has(pkg))
        return yield* notLoaded("already in use by pico's own plugin");
      const switched = switchedOff(options.toml.plugins.get(pkg) ?? {});
      if (switched !== undefined) return yield* Effect.fail(switched);
      const folder = options.userFolders.get(pkg);
      if (folder !== undefined) return yield* notLoaded(`also in ${folder}`);
      return yield* located(options.home, pkg, version).pipe(
        Effect.flatMap(imported),
        Effect.mapError(problem),
      );
    });
  return [...options.installed].map(([pkg, version]) => ({
    package: pkg,
    definition: load(pkg, version),
  }));
};
