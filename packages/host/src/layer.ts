import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import type * as Path from "effect/Path";
import type * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Kernel from "@usepico/kernel";
import type { BadConfig } from "./bad-config.ts";
import { diskPlugins } from "./installed/disk-plugins.ts";
import { dataDir, userDir } from "./home.ts";
import type { HostPlugin } from "./host-plugin.ts";
import { type LoadedPlugins, loadPlugins } from "./load-plugins.ts";
import { ownPlugins } from "./own-plugins.ts";
import { isPackageName } from "./package-name.ts";
import { readPicoToml } from "./pico-toml.ts";
import { planOf, problem } from "./plan.ts";
import { readPluginsJson } from "./installed/plugins-json.ts";
import { type Report, reportLayer } from "./report.ts";
import { userFolders } from "./user-plugins/user-folders.ts";
import { userPlugins, writeEditorTsconfig } from "./user-plugins/user-plugins.ts";

// None of these takes the plugin name of one of pico's own that is loaded.
const withoutOwnNames = (
  { loaded, unloaded }: LoadedPlugins,
  own: ReadonlyArray<HostPlugin>,
): LoadedPlugins => {
  const owners = new Map(own.map((plugin) => [plugin.definition.api.name, plugin.package]));
  const isTaken = ({ definition }: HostPlugin) => owners.has(definition.api.name);
  return {
    loaded: loaded.filter((plugin) => !isTaken(plugin)),
    unloaded: [
      ...unloaded,
      ...loaded.filter(isTaken).map(({ package: pkg, definition: { api } }) => ({
        package: pkg,
        ...problem(
          `the plugin name ${api.name} is already in use by pico's own plugin ${owners.get(api.name)}`,
        ),
      })),
    ],
  };
};

export const layer = (options: {
  readonly home: string;
  readonly homedir: string;
  readonly release: string;
  readonly plugins: ReadonlyArray<HostPlugin>;
}): Layer.Layer<
  Kernel.PluginStatuses | Kernel.ActionTable | Report,
  BadConfig,
  FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner
> =>
  Layer.unwrap(
    Effect.gen(function* () {
      if (!options.home.startsWith("/"))
        return yield* Effect.die(`home "${options.home}" is not an absolute path`);
      const toml = yield* readPicoToml(`${userDir(options.home)}/pico.toml`);
      const ownInRelease = yield* ownPlugins(options.release, toml);
      const packages = [...options.plugins, ...ownInRelease].map((plugin) => plugin.package);
      const invalid = packages.find((name) => !isPackageName(name));
      if (invalid !== undefined)
        return yield* Effect.die(`"${invalid}" is not a valid npm package name`);
      const twice = packages.find((name, index) => packages.indexOf(name) !== index);
      if (twice !== undefined) return yield* Effect.die(`two plugins have the package ${twice}`);
      const { home, release } = options;
      const ownPackages = new Set(packages);
      const installed = yield* readPluginsJson(`${home}/state/plugins.json`);
      const folders = yield* userFolders(home);
      if (folders !== undefined) yield* writeEditorTsconfig(home, release);
      // The type checks run while pico's own plugins load. No other plugin's code runs before those have.
      const { own, user } = yield* Effect.all(
        {
          own: loadPlugins(ownInRelease),
          user: userPlugins({
            home,
            release,
            folders: folders ?? [],
            ownPackages,
            installed,
            toml,
          }),
        },
        { concurrency: "unbounded" },
      );
      const on = [...options.plugins, ...own.loaded];
      const disk = diskPlugins({
        home,
        installed,
        ownPackages,
        userFolders: new Map((folders ?? []).map(({ package: pkg, folder }) => [pkg, folder])),
        toml,
      });
      const others = withoutOwnNames(yield* loadPlugins([...disk, ...user]), on);
      const plan = yield* planOf(
        toml,
        [...on, ...others.loaded],
        [...own.unloaded, ...others.unloaded],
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
