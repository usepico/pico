import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import type * as Path from "effect/Path";
import type * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Result from "effect/Result";
import * as Kernel from "@usepico/kernel";
import type { StartProblem } from "@usepico/kernel-api";
import { buildPage, type PageFailed, type PagePlugin } from "@usepico/page-build";
import type { BadConfig } from "./bad-config.ts";
import { dataDir, userDir } from "./home.ts";
import type { HostPlugin } from "./host-plugin.ts";
import { type LoadedPlugins, loadPlugins } from "./load-plugins.ts";
import { ownPlugins } from "./own-plugins.ts";
import { isPackageName } from "./package-name.ts";
import { readPicoToml } from "./pico-toml.ts";
import { planOf, problem } from "./plan.ts";
import { imported } from "./plugin-module.ts";
import { type Report, reportLayer } from "./report.ts";
import { openFaults } from "./user-plugins/faults.ts";
import { userFolders } from "./user-plugins/user-folders.ts";
import { checkedPlugins, unchecked, writeEditorTsconfig } from "./user-plugins/user-plugins.ts";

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

const pageHalf = (
  from: PagePlugin["from"],
  pkg: string,
  { dir, ui }: { readonly dir: string; readonly ui: string | undefined },
): ReadonlyArray<PagePlugin> => (ui === undefined ? [] : [{ package: pkg, from, dir, ui }]);

export const layer = (options: {
  readonly home: string;
  readonly homedir: string;
  readonly release: string;
  readonly version: string;
  // The pid of the pico-launcher that started this daemon, when one did.
  readonly launcher: string | undefined;
  readonly plugins: ReadonlyArray<HostPlugin>;
  // Why the plugins in the home's user/plugins/ are off, when none of them is to load.
  readonly userPluginsOff?: string;
  readonly refuseStart?: (problems: ReadonlyArray<StartProblem>) => Effect.Effect<void>;
}): Layer.Layer<
  Kernel.PluginStatuses | Kernel.ActionTable | Report,
  BadConfig | PageFailed,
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
      const { home, release, version } = options;
      const ownPackages = new Set(packages);
      const folders = yield* userFolders(home);
      if (folders !== undefined) yield* writeEditorTsconfig(home, release);
      const faults = yield* openFaults({
        home,
        release,
        launcher: options.launcher,
        folders: folders ?? [],
      });
      const load = (main: string) => Effect.mapError(imported(main), problem);
      const loadUser = (pkg: string, main: string) =>
        Effect.flatMap(faults.loading(pkg, "module"), () => load(main)).pipe(
          Effect.ensuring(faults.done(pkg)),
          Effect.map((definition) => ({
            ...definition,
            setup: (settings: Parameters<typeof definition.setup>[0]) =>
              Effect.flatMap(faults.loading(pkg, "setup"), () => definition.setup(settings)).pipe(
                Effect.ensuring(faults.done(pkg)),
              ),
          })),
        );
      // No other plugin's code runs in this process before pico's own plugins have loaded.
      const { own, checked } = yield* Effect.all(
        {
          own: loadPlugins(
            ownInRelease.map(({ package: pkg, main, off }) => ({
              package: pkg,
              definition: off === undefined ? load(main) : Effect.fail(off),
            })),
            "unbounded",
          ),
          checked: Effect.gen(function* () {
            const user =
              options.userPluginsOff === undefined
                ? (yield* checkedPlugins({
                    home,
                    release,
                    folders: folders ?? [],
                    ownPackages,
                    toml,
                  })).map(({ package: pkg, plugin }) => {
                    const ended = faults.off.get(pkg);
                    return {
                      package: pkg,
                      plugin: ended === undefined ? plugin : Result.fail(problem(ended)),
                    };
                  })
                : unchecked(folders ?? [], toml, options.userPluginsOff);
            const page = yield* buildPage({
              home,
              release,
              version,
              plugins: [
                ...ownInRelease.flatMap((plugin) =>
                  plugin.off === undefined ? pageHalf("pico", plugin.package, plugin) : [],
                ),
                ...user.flatMap(({ package: pkg, plugin }) =>
                  Result.isSuccess(plugin) ? pageHalf("user", pkg, plugin.success) : [],
                ),
              ],
            });
            const failed = new Map(page.failed.map(({ package: pkg, reason }) => [pkg, reason]));
            return {
              page: page.id,
              user: user.map(({ package: pkg, plugin }) => {
                const reason = failed.get(pkg);
                return {
                  package: pkg,
                  definition:
                    reason !== undefined
                      ? Effect.fail(problem(reason))
                      : Result.isSuccess(plugin)
                        ? loadUser(pkg, plugin.success.main)
                        : Effect.fail(plugin.failure),
                };
              }),
            };
          }),
        },
        { concurrency: "unbounded" },
      );
      const on = [...options.plugins, ...own.loaded];
      const others = withoutOwnNames(yield* loadPlugins(checked.user, 1), on);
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
        reportLayer({ page: checked.page, plan, started, own: ownPackages }),
        Kernel.layer({
          plugins: [...started.values()],
          onBootStep: (step) =>
            step._tag === "Refused" && options.refuseStart !== undefined
              ? options.refuseStart(step.problems)
              : Effect.void,
        }),
      );
    }),
  );
