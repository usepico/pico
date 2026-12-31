import type * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import type * as Query from "effect/ui/Query";
import type { UiHook, UiPlugin } from "@usepico/ui/client";

// The handlers a plugin gives while its scope is open. A stream is run once for every hook and root that
// reads it, and starts at once, so a first list it gives without waiting is there in the first list of
// plugins that holds the plugin. A stream that ends or dies keeps the last list it gave. given ends once the
// handlers are known: at once for a list, and for a stream when it has given its first list, ended or died.
export const handlersOf = (
  plugin: string,
  hooks: UiPlugin.Handlers<UiPlugin.Services | Query.Cache>,
  own: Context.Context<UiPlugin.Services | Query.Cache>,
  scope: Scope.Scope,
) =>
  Effect.gen(function* () {
    if (!Stream.isStream(hooks)) return { hooks, given: Effect.void };
    const first = yield* Deferred.make<void>();
    const given = yield* SubscriptionRef.make<ReadonlyArray<UiHook.Handler>>([]);
    yield* Stream.runForEach(Stream.provideContext(hooks, own), (next) =>
      Effect.andThen(SubscriptionRef.set(given, next), Deferred.succeed(first, undefined)),
    ).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning(`the hooks of ${plugin} failed`, cause).pipe(
          Effect.annotateLogs({ plugin }),
        ),
      ),
      Effect.ensuring(Deferred.succeed(first, undefined)),
      Effect.forkIn(scope, { startImmediately: true }),
    );
    return { hooks: SubscriptionRef.changes(given), given: Deferred.await(first) };
  });
