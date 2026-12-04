import * as Channel from "effect/Channel";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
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

// Stream.updateContext merges into the context its consumer pulls with, and a scope's finalizers
// run with the context of the fiber that closes it, so the stream gets a scope and pulls of its own.
export const streamWithOwnServices =
  <R>(own: Context.Context<R>) =>
  <A, E>(stream: Stream.Stream<A, E, R>): Stream.Stream<A, E> => {
    const owned = withOwnServices(own);
    return Stream.fromChannel(
      Channel.fromTransform((upstream, outer) =>
        Effect.gen(function* () {
          const inner = yield* Scope.make();
          yield* Scope.addFinalizerExit(outer, (exit) => owned(Scope.close(inner, exit)));
          const pull = yield* owned(Channel.toTransform(stream.channel)(upstream, inner));
          return owned(pull);
        }),
      ),
    );
  };
