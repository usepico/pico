import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Core from "@pico/core";
import { type HandlerServices, Lifecycle, Plugin } from "@pico/plugin-api";

type Enabled = Parameters<typeof Core.layer>[0]["plugins"][number];
type Dependencies = NonNullable<Parameters<typeof Plugin.define>[1]["requires"]>;

interface Where {
  readonly database?: string;
  readonly data?: string;
}

// A real directory waits on I/O, so a TestClock test could move the clock before a setup starts.
const noDisk = FileSystem.layerNoop({ makeDirectory: () => Effect.void });

export const coreLayer = (where: Where, plugins: ReadonlyArray<Enabled>) =>
  Core.layer({
    database: where.database ?? ":memory:",
    data: where.data ?? "/test/data",
    plugins,
  }).pipe(Layer.provide(where.data === undefined ? noDisk : BunFileSystem.layer));

const Probe = Plugin.api("test/probe", {});

export const probe = (
  options: Where & {
    readonly plugins?: ReadonlyArray<Enabled["definition"]>;
    readonly requires?: Dependencies;
    readonly optional?: Dependencies;
  },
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
      const plugins = [...(options.plugins ?? []), definition];
      return Layer.effectContext(Deferred.await(captured)).pipe(
        Layer.provideMerge(
          coreLayer(
            options,
            plugins.map((plugin) => ({ definition: plugin, settings: {} })),
          ),
        ),
      );
    }),
  );

export const loadFailure = (options: Parameters<typeof probe>[0]) =>
  Layer.build(probe(options)).pipe(
    Effect.scoped,
    Effect.match({
      onSuccess: () => "loaded",
      onFailure: (error) =>
        error instanceof Core.LoadFailed ? Object.fromEntries(Object.entries(error.reason)) : error,
    }),
  );

export const statusesOf = (options: Parameters<typeof probe>[0]) =>
  Effect.scoped(
    Effect.map(Layer.build(probe(options)), (context) =>
      Object.fromEntries(Context.get(context, Core.PluginStatuses)),
    ),
  );
