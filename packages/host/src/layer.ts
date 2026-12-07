import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import type * as PlatformError from "effect/PlatformError";
import * as Core from "@pico/core";
import type { PluginId } from "@pico/plugin-api";
import { type Boot, bootReport, bootWarnings } from "./boot-report.ts";
import type { OnBootStep } from "./boot-step.ts";
import { builtinsIn } from "./builtin-plugins.ts";
import { Config } from "./api/config.ts";
import { configFile } from "./config-file.ts";
import { configPlugin } from "./config-plugin.ts";
import type { Definition } from "./definition.ts";
import { type Found, idOf, type Source } from "./found-plugin.ts";
import { homeAt } from "./home.ts";
import { knownPlugins } from "./known-plugin.ts";
import { picoToml } from "./api/pico-toml.ts";
import { type Planned, planOf, unshared } from "./plan.ts";
import { idClashes, nameClashes } from "./plugin-conflict.ts";
import { pluginsIn } from "./plugin-dirs.ts";
import { Plugins } from "./api/plugins.ts";
import { pluginsPlugin } from "./plugins-plugin.ts";
import { shareModules } from "./shared-modules.ts";

const isNotFound = (error: PlatformError.PlatformError) => error.reason._tag === "NotFound";

const hosted = [Config.id, Plugins.id];

const atHost = hosted.map((id) => ({ _tag: "Host", id }) as const);

const locatedAt = (source: Source, id: PluginId) => ({ ...source, id });

const located = (plugins: ReadonlyArray<Found>) =>
  plugins.flatMap((plugin) => {
    const id = idOf(plugin);
    return id === undefined ? [] : [locatedAt(plugin.source, id)];
  });

const startsOf = (plans: ReadonlyArray<Planned>) =>
  plans.flatMap((plan) => (plan._tag === "Start" ? [plan] : []));

const startedAt = (plans: ReadonlyArray<Planned>) =>
  startsOf(plans).map(({ source, definition }) => locatedAt(source, definition.api.id));

export const layer = (options: {
  readonly home: string;
  readonly builtins: ReadonlyArray<Definition>;
  readonly onBootStep?: OnBootStep;
  readonly importDeadline?: Duration.Duration;
  readonly setupTimeout?: Duration.Duration;
}) =>
  Layer.unwrap(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = homeAt(path, options.home);
      const onBootStep = options.onBootStep ?? (() => Effect.void);
      const toml = yield* picoToml(home.picoToml);
      yield* shareModules;
      const found = [
        ...(yield* builtinsIn(options.builtins)),
        ...(yield* pluginsIn(home.plugins, { onBootStep, deadline: options.importDeadline }).pipe(
          Effect.catchIf(isNotFound, () => Effect.succeed([])),
        )),
      ];
      const duplicates = yield* idClashes([
        ...atHost,
        ...located(found.filter(({ _tag }) => _tag !== "Misnamed")),
      ]);
      yield* onBootStep({ _tag: "CheckSettings" });
      const settled = yield* Effect.forEach(found, (plugin) =>
        planOf(plugin, toml.plugins, duplicates),
      );
      const sharedNames = yield* nameClashes([...atHost, ...startedAt(settled)]);
      const planned = settled.map((plan) => unshared(plan, sharedNames));
      const started = startsOf(planned);
      const warnings = bootWarnings(path, toml, hosted, found);
      yield* fs.makeDirectory(home.state, { recursive: true });
      const booted = yield* Deferred.make<Boot>();
      const shared = {
        file: yield* configFile(fs, path, home.picoToml),
        boot: toml,
        plugins: knownPlugins(hosted, found, duplicates),
      };
      const client = Layer.effectContext(
        Effect.map(Effect.context<Core.Client>(), Context.pick(Core.Client)),
      );
      return Layer.merge(bootReport(hosted, planned, warnings, booted), client).pipe(
        Layer.provide(
          Core.layer({
            database: home.database,
            data: home.data,
            onBootStep,
            setupTimeout: options.setupTimeout,
            plugins: [
              { definition: configPlugin(shared, booted), settings: {}, yields: false },
              { definition: pluginsPlugin(shared, booted), settings: {}, yields: false },
              ...started.map(({ source, definition, settings }) => ({
                definition,
                settings,
                yields: source._tag === "Directory",
              })),
            ],
          }),
        ),
      );
    }),
  );
