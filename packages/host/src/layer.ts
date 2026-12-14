import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Kernel from "@pico/kernel";
import type { BadConfig } from "./bad-config.ts";
import { dataDir } from "./home.ts";
import type { HostPlugin } from "./host-plugin.ts";
import { readPicoToml } from "./pico-toml.ts";
import { planOf } from "./plan.ts";
import { type Report, reportLayer } from "./report.ts";

const npmName = /^(?:@[a-z0-9-][a-z0-9._-]*\/)?[a-z0-9-][a-z0-9._-]*$/;

export const layer = (options: {
  readonly home: string;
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
      const packages = options.plugins.map((plugin) => plugin.package);
      const invalid = packages.find((name) => name.length > 214 || !npmName.test(name));
      if (invalid !== undefined)
        return yield* Effect.die(`"${invalid}" is not a valid npm package name`);
      const twice = packages.find((name, index) => packages.indexOf(name) !== index);
      if (twice !== undefined) return yield* Effect.die(`two plugins have the package ${twice}`);
      const plan = yield* planOf(
        yield* readPicoToml(`${options.home}/user/pico.toml`),
        options.plugins,
      );
      const started = new Map<HostPlugin, Kernel.Enabled>();
      for (const { plugin, decision } of plan.plugins)
        if (decision._tag === "Start")
          started.set(plugin, {
            definition: plugin.definition,
            settings: decision.settings,
            dataDir: dataDir(options.home, plugin.package),
          });
      const fs = yield* FileSystem.FileSystem;
      yield* Effect.forEach(
        started.values(),
        ({ dataDir }) =>
          Effect.orDie(
            Effect.andThen(
              fs.makeDirectory(dataDir, { recursive: true }),
              fs.chmod(dataDir, 0o700),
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
