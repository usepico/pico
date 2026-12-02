import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Core from "@pico/core";
import { type HandlerServices, Lifecycle, Plugin } from "@pico/plugin-api";

type Definition = Parameters<typeof Core.layer>[0]["plugins"][number]["definition"];
type Dependencies = NonNullable<Parameters<typeof Plugin.define>[1]["requires"]>;

const Probe = Plugin.api("test/probe", {});

export const probe = (options: {
  readonly database?: string;
  readonly plugins?: ReadonlyArray<Definition>;
  readonly requires?: Dependencies;
  readonly optional?: Dependencies;
}) =>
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
          Core.layer({
            database: options.database ?? ":memory:",
            plugins: plugins.map((plugin) => ({ definition: plugin, settings: {} })),
          }),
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
