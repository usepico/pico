import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import {
  Actions,
  Delegate,
  Hooks,
  Lifecycle,
  PluginData,
  Providers,
  Sessions,
  Transcript,
} from "@pico/plugin-api";

const withoutPluginServices = Context.omit(
  Actions,
  Delegate,
  Hooks,
  Lifecycle,
  PluginData,
  Providers,
  Sessions,
  Transcript,
);

const ownContext =
  <R>(own: Context.Context<R>) =>
  (ambient: Context.Context<never>): Context.Context<R> =>
    Context.merge(withoutPluginServices(ambient), own);

export const withOwnServices =
  <R>(own: Context.Context<R>) =>
  <A, E>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E> =>
    Effect.updateContext(effect, ownContext(own));
