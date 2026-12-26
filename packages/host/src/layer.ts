import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Kernel from "@usepico/kernel";
import type { BadConfig } from "./bad-config.ts";
import { diskPlugins } from "./installed/disk-plugins.ts";
import { dataDir, userDir } from "./home.ts";
import type { HostPlugin } from "./host-plugin.ts";
import { ownPlugins } from "./own-plugins.ts";
import { isPackageName } from "./package-name.ts";
import { readPicoToml } from "./pico-toml.ts";
import { planOf } from "./plan.ts";
import { readPluginsJson } from "./installed/plugins-json.ts";
import { type Report, reportLayer } from "./report.ts";

export const layer = (options: {
  readonly home: string;
  readonly homedir: string;
  readonly release: string;
  readonly plugins: ReadonlyArray<HostPlugin>;
}): Layer.Layer<
  Kernel.PluginStatuses | Kernel.ActionTable | Report,
  BadConfig,
  FileSystem.FileSystem
> =>
  Layer.unwrap(
    Effect.gen(function* () {
      if (!options.home.startsWith("/"))
        return yield* Effect.die(`home "${options.home}" is not an absolute path`);
      const toml = yield* readPicoToml(`${userDir(options.home)}/pico.toml`);
      const own = yield* ownPlugins(options.release, toml);
      const on = [...options.plugins, ...own.loaded];
      const packages = [...on, ...own.unloaded].map((plugin) => plugin.package);
      const invalid = packages.find((name) => !isPackageName(name));
      if (invalid !== undefined)
        return yield* Effect.die(`"${invalid}" is not a valid npm package name`);
      const twice = packages.find((name, index) => packages.indexOf(name) !== index);
      if (twice !== undefined) return yield* Effect.die(`two plugins have the package ${twice}`);
      const disk = yield* diskPlugins({
        home: options.home,
        installed: yield* readPluginsJson(`${options.home}/state/plugins.json`),
        own: { on, off: own.unloaded },
        toml,
      });
      const plan = yield* planOf(
        toml,
        [...on, ...disk.loaded],
        [...own.unloaded, ...disk.unloaded],
      );
      const started = new Map<HostPlugin, Kernel.Enabled>();
      for (const { plugin, decision } of plan.plugins)
        if (decision._tag === "Start")
          started.set(plugin, {
            definition: plugin.definition,
            settings: decision.settings,
            paths: {
              data: dataDir(options.home, plugin.package),
              user: userDir(options.home),
              homedir: options.homedir,
            },
          });
      const fs = yield* FileSystem.FileSystem;
      yield* Effect.forEach(
        started.values(),
        ({ paths }) =>
          Effect.orDie(
            Effect.andThen(
              fs.makeDirectory(paths.data, { recursive: true }),
              fs.chmod(paths.data, 0o700),
            ),
          ),
        { discard: true },
      );
      return Layer.provideMerge(
        reportLayer(plan, started),
        Kernel.layer({ plugins: [...started.values()] }),
      );
    }),
  );
