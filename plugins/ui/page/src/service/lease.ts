import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Scope from "effect/Scope";

// The roots of a plugin hold its layer; once the plugin has left the list no new root may, and the
// layer closes after the last root let go, so no root runs on a closed layer.
export const leaseOn = (scope: Scope.Closeable) =>
  Effect.map(Deferred.make<void>(), (idle) => {
    let listed = true;
    let holders = 0;
    const settle = Effect.suspend(() =>
      !listed && holders === 0 ? Deferred.succeed(idle, undefined) : Effect.void,
    );
    return {
      hold: Effect.acquireRelease(
        Effect.sync(() => {
          if (listed) holders += 1;
          return listed;
        }),
        (held) =>
          held
            ? Effect.andThen(
                Effect.sync(() => {
                  holders -= 1;
                }),
                settle,
              )
            : Effect.void,
      ),
      leave: Effect.andThen(
        Effect.sync(() => {
          listed = false;
        }),
        settle,
      ),
      close: Effect.andThen(Deferred.await(idle), Scope.close(scope, Exit.void)),
    };
  });
