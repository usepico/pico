import * as Effect from "effect/Effect";
import type { HostPlugin } from "../host-plugin.ts";
import { located, versionNameError } from "./located.ts";
import { loadPlugins } from "../load-plugins.ts";
import { isPackageName } from "../package-name.ts";
import type { PicoToml } from "../pico-toml.ts";
import { switchedOff, type Unloaded } from "../plan.ts";
import { imported } from "../plugin-module.ts";
import type { Installed } from "./plugins-json.ts";

// Loads every plugin plugins.json installs. None takes the package or the name of one of pico's own.
export const diskPlugins = (options: {
  readonly home: string;
  readonly installed: Installed;
  readonly own: { readonly on: ReadonlyArray<HostPlugin>; readonly off: ReadonlyArray<Unloaded> };
  readonly toml: PicoToml;
}) => {
  const { on, off } = options.own;
  const ownPackages = new Set([...on, ...off].map((plugin) => plugin.package));
  const ownNames = new Map(on.map((plugin) => [plugin.definition.api.name, plugin.package]));
  const load = (pkg: string, version: string) =>
    Effect.gen(function* () {
      if (!isPackageName(pkg))
        return yield* Effect.fail(`"${pkg}" is not a valid npm package name`);
      const badVersion = versionNameError(version);
      if (badVersion !== undefined)
        return yield* Effect.fail(`"${version}" is not a version name: ${badVersion}`);
      if (ownPackages.has(pkg))
        return yield* Effect.fail(
          `${options.home}/plugins/${pkg}/${version} is not loaded: the package name ${pkg} is already in use by pico's own plugin`,
        );
      const switched = switchedOff(options.toml.plugins.get(pkg) ?? {});
      if (switched !== undefined) return yield* Effect.fail(switched);
      const definition = yield* imported(yield* located(options.home, pkg, version));
      const owner = ownNames.get(definition.api.name);
      if (owner !== undefined)
        return yield* Effect.fail(
          `the plugin name ${definition.api.name} is already in use by pico's own plugin ${owner}`,
        );
      return definition;
    });
  return loadPlugins(
    [...options.installed].map(([pkg, version]) => ({
      package: pkg,
      definition: load(pkg, version),
    })),
  );
};
