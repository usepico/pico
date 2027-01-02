import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import type * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Result from "effect/Result";
import * as Kernel from "@usepico/kernel";
import type { StartProblem } from "@usepico/kernel-api";
import { buildPage, type PageFailed } from "@usepico/page-build";
import type { BadConfig } from "./pico-toml/bad-config.ts";
import { readConfig } from "./config.ts";
import { dataDir, userDir } from "./home.ts";
import type { HostPlugin } from "./host-plugin.ts";
import { type LoadedPlugins, loadPlugins } from "./load-plugins.ts";
import { makeMustStart } from "./must-start.ts";
import { ownPlugins, restrictedPlugins } from "./own-plugins.ts";
import { isPackageName } from "./package-name.ts";
import { planOf, problem } from "./plan.ts";
import { imported } from "./plugin-module.ts";
import { type Report, reportLayer } from "./report.ts";
import { openFaults } from "./user-plugins/faults.ts";
import {
  checkedPlugins,
  pagePlugins,
  unchecked,
  withPageFailures,
  writeEditorTsconfig,
} from "./user-plugins/user-plugins.ts";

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
  readonly version: string;
  // The pid of the pico-launcher that started this daemon, when one did.
  readonly launcher: string | undefined;
  readonly plugins: ReadonlyArray<HostPlugin>;
  // Runs the preset, the builtin plugins and no user plugin, and reads no pico.toml: each other plugin
  // is off for the reason.
  readonly restricted?: { readonly reason: string; readonly preset: ReadonlyArray<string> };
  readonly refuseStart?: (problems: ReadonlyArray<StartProblem>) => Effect.Effect<void>;
}): Layer.Layer<
  Kernel.PluginStatuses | Kernel.ActionTable | Report,
  BadConfig | PageFailed,
  FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner
> =>
  Layer.unwrap(
    Effect.gen(function* () {
      const path = yield* Path.Path;
      if (!path.isAbsolute(options.home))
        return yield* Effect.die(`home "${options.home}" is not an absolute path`);
      const { home, release, version } = options;
      const { restricted } = options;
      const mustStart = makeMustStart();
      const config = yield* readConfig({
        home,
        release,
        builtin: options.plugins.map((plugin) => plugin.package),
        ...(restricted === undefined ? {} : { preset: restricted.preset }),
      });
      const { toml, folders } = config;
      const ownInRelease =
        restricted === undefined
          ? ownPlugins(config.own, toml)
          : restrictedPlugins(config.own, new Set(restricted.preset), restricted.reason);
      const packages = [...options.plugins, ...ownInRelease].map((plugin) => plugin.package);
      const invalid = packages.find((name) => !isPackageName(name));
      if (invalid !== undefined)
        return yield* Effect.die(`"${invalid}" is not a valid npm package name`);
      const twice = packages.find((name, index) => packages.indexOf(name) !== index);
      if (twice !== undefined) return yield* Effect.die(`two plugins have the package ${twice}`);
      const ownPackages = new Set(packages);
      if (folders !== undefined) yield* writeEditorTsconfig(home, release);
      const faults = yield* openFaults({
        home,
        release,
        launcher: options.launcher,
        version,
        folders: folders ?? [],
      });
      const load = (main: string) => Effect.mapError(imported(main), problem);
      const loadUser = (pkg: string, main: string) =>
        Effect.flatMap(faults.loading(pkg, "module"), () => load(main)).pipe(
          Effect.ensuring(faults.done(pkg)),
          Effect.map((definition) => ({
            ...definition,
            setup: () =>
              Effect.flatMap(faults.loading(pkg, "setup"), () => definition.setup()).pipe(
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
              restricted === undefined
                ? (yield* checkedPlugins({
                    typeCheckDir: `${home}/cache/type-check`,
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
                : unchecked(folders ?? [], restricted.reason);
            const page = yield* buildPage({
              home,
              release,
              version,
              plugins: pagePlugins(ownInRelease, user),
            });
            return {
              page: page.id,
              user: withPageFailures(user, page.failed).map(({ package: pkg, plugin }) => ({
                package: pkg,
                definition: Result.isSuccess(plugin)
                  ? loadUser(pkg, plugin.success.main)
                  : Effect.fail(plugin.failure),
              })),
            };
          }),
        },
        { concurrency: "unbounded" },
      );
      const on = [...options.plugins, ...own.loaded.map(mustStart.watch)];
      const others = withoutOwnNames(yield* loadPlugins(checked.user, 1), on);
      const descriptions = new Map<string, string>();
      for (const { package: pkg, description } of [
        ...(folders ?? []),
        ...options.plugins,
        ...ownInRelease,
      ])
        if (description === undefined) descriptions.delete(pkg);
        else descriptions.set(pkg, description);
      const plan = planOf(toml, [...on, ...others.loaded], [...own.unloaded, ...others.unloaded]);
      const started = new Map<HostPlugin, Kernel.Enabled>();
      for (const { plugin, decision } of plan.plugins)
        if (decision._tag === "Start")
          started.set(plugin, {
            definition: plugin.definition,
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
        reportLayer({
          page: checked.page,
          plan,
          started,
          own: ownPackages,
          toml: restricted === undefined ? toml : { plugins: new Map(), unknownKeys: [] },
          descriptions,
        }),
        Kernel.layer({
          plugins: [...started.values()],
          onBootStep: (step) =>
            Effect.gen(function* () {
              yield* mustStart.onStep;
              if (step._tag === "SetUp") return;
              // Before any pico/kernel/started handler, which may resume runs, and whatever a
              // start-check handler answered.
              const found = yield* mustStart.problems(plan);
              const problems = step._tag === "Refused" ? [...step.problems, ...found] : found;
              if (problems.length === 0) return;
              if (options.refuseStart !== undefined) yield* options.refuseStart(problems);
              return yield* Effect.die(new Kernel.StartRefused({ problems }));
            }),
        }),
      );
    }),
  );
