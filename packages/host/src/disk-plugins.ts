import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import type { HostPlugin } from "./host-plugin.ts";
import { located, versionNameError } from "./installed.ts";
import { isPackageName } from "./package-name.ts";
import type { PicoToml } from "./pico-toml.ts";
import { switchedOff, type Unloaded } from "./plan.ts";
import { imported } from "./plugin-module.ts";
import type { Installed } from "./plugins-json.ts";

export interface DiskPlugins {
  readonly loaded: ReadonlyArray<HostPlugin>;
  readonly unloaded: ReadonlyArray<Unloaded>;
}

// Loads every plugin plugins.json installs, all at once, so plugins that hang cost one import
// timeout together. A plugin that cannot load is off with the reason, and the others load as usual.
export const diskPlugins = (options: {
  readonly home: string;
  readonly installed: Installed;
  readonly builtins: ReadonlyArray<HostPlugin>;
  readonly toml: PicoToml;
}) =>
  Effect.gen(function* () {
    const builtinPackages = new Set(options.builtins.map((plugin) => plugin.package));
    const builtinNames = new Set(options.builtins.map((plugin) => plugin.definition.api.name));
    const load = (pkg: string, version: string) =>
      Effect.gen(function* () {
        if (!isPackageName(pkg))
          return yield* Effect.fail(`"${pkg}" is not a valid npm package name`);
        const badVersion = versionNameError(version);
        if (badVersion !== undefined)
          return yield* Effect.fail(`"${version}" is not a version name: ${badVersion}`);
        if (builtinPackages.has(pkg))
          return yield* Effect.fail(`a builtin plugin also has the package ${pkg}`);
        const switched = switchedOff(options.toml.plugins.get(pkg) ?? {});
        if (switched !== undefined) return yield* Effect.fail(switched);
        const definition = yield* imported(yield* located(options.home, pkg, version));
        if (builtinNames.has(definition.api.name))
          return yield* Effect.fail(`a builtin plugin is also named ${definition.api.name}`);
        return { package: pkg, definition };
      });
    const results = yield* Effect.forEach(
      options.installed,
      ([pkg, version]) =>
        Effect.map(Effect.result(load(pkg, version)), (result) => ({ pkg, result })),
      { concurrency: "unbounded" },
    );
    return {
      loaded: results.flatMap(({ result }) => (Result.isSuccess(result) ? [result.success] : [])),
      unloaded: results.flatMap(({ pkg, result }) =>
        Result.isFailure(result) ? [{ package: pkg, reason: result.failure }] : [],
      ),
    } satisfies DiskPlugins;
  });
