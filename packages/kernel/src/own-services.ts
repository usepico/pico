import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Scope from "effect/Scope";
import { Actions, Hooks, Kernel, PluginData } from "@pico/kernel-api";

const withoutPluginServices = Context.omit(Actions, Hooks, Kernel, PluginData, Scope.Scope);

export const withOwnServices =
  <R>(own: Context.Context<R>) =>
  <A, E>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E> =>
    Effect.updateContext(effect, (ambient: Context.Context<never>) =>
      Context.merge(withoutPluginServices(ambient), own),
    );
