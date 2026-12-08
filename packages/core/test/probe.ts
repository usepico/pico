import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Core from "@pico/core";
import { layerSharingSql } from "@pico/core/testing";
import { type HandlerServices, Lifecycle, Plugin } from "@pico/plugin-api";

type Enabled = Parameters<typeof Core.layer>[0]["plugins"][number];
type Dependencies = NonNullable<Parameters<typeof Plugin.define>[1]["requires"]>;

interface Where {
  readonly database?: string;
  readonly data?: string;
  readonly onBootStep?: (step: Core.BootStep) => Effect.Effect<void>;
}

// A real directory waits on I/O, so a TestClock test could move the clock before a setup starts.
const noDisk = FileSystem.layerNoop({ makeDirectory: () => Effect.void });

export const coreLayer = (where: Where, plugins: ReadonlyArray<Enabled>) =>
  Core.layer({
    database: where.database ?? ":memory:",
    data: where.data ?? "/test/data",
    plugins,
    ...(where.onBootStep === undefined ? {} : { onBootStep: where.onBootStep }),
  }).pipe(Layer.provide(where.data === undefined ? noDisk : BunFileSystem.layer));

const Probe = Plugin.api("test/probe", {});

type ProbeOptions = Where & {
  readonly plugins?: ReadonlyArray<Enabled["definition"]>;
  readonly yielding?: ReadonlyArray<Enabled["definition"]>;
  readonly requires?: Dependencies;
  readonly optional?: Dependencies;
};

const probeOn = <Out, E>(
  options: ProbeOptions,
  core: (plugins: ReadonlyArray<Enabled>) => Layer.Layer<Out, E>,
) =>
  Layer.unwrap(
    Effect.gen(function* () {
      const captured = yield* Deferred.make<Context.Context<HandlerServices>>();
      const definition = Plugin.define(Probe, {
        requires: options.requires ?? [],
        optional: options.optional ?? [],
        setup: () =>
          Lifecycle.afterStartup(
            Effect.flatMap(Effect.context<HandlerServices>(), (services) =>
              Deferred.succeed(captured, services),
            ),
          ),
      });
      const plugins = [
        ...[...(options.plugins ?? []), definition].map((plugin) => ({
          definition: plugin,
          settings: {},
          yields: false,
        })),
        ...(options.yielding ?? []).map((plugin) => ({
          definition: plugin,
          settings: {},
          yields: true,
        })),
      ];
      return Layer.effectContext(Deferred.await(captured)).pipe(Layer.provideMerge(core(plugins)));
    }),
  );

export const probe = (options: ProbeOptions) =>
  probeOn(options, (plugins) => coreLayer(options, plugins));

export const probeSharingSql = (options: ProbeOptions & { readonly database: string }) =>
  probeOn(options, (plugins) =>
    layerSharingSql({ database: options.database, data: "/test/data", plugins }).pipe(
      Layer.provide(noDisk),
    ),
  );

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

export const loadDefect = (options: Parameters<typeof probe>[0]) =>
  Effect.map(Effect.exit(Effect.scoped(Layer.build(probe(options)))), (exit) =>
    Exit.isSuccess(exit)
      ? "loaded"
      : `${Cause.hasDies(exit.cause) ? "died" : "failed"}: ${messageOf(Cause.squash(exit.cause))}`,
  );

export const statusesOf = (options: Parameters<typeof probe>[0]) =>
  Effect.scoped(
    Effect.map(Layer.build(probe(options)), (context) =>
      Object.fromEntries(Context.get(context, Core.PluginStatuses)),
    ),
  );
