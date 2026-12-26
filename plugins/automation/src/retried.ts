import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import * as ClusterError from "effect/cluster/ClusterError";
import * as SqlError from "effect/sql/SqlError";
import { Source } from "./log/log.ts";

export type Retried = <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;

const isStorageFailure = (cause: Cause.Cause<unknown>) =>
  cause.reasons.some(
    (reason) =>
      Cause.isDieReason(reason) &&
      (reason.defect instanceof ClusterError.PersistenceError ||
        reason.defect instanceof SqlError.SqlError),
  );

// What fails in a run becomes the result of its execution for good, so a failure of our storage
// has to wait here until it is over. A stop of pico cuts the wait, also in a compensation, which
// is uninterruptible.
export const retriedIn =
  (scope: Scope.Scope): Retried =>
  (effect) => {
    const again: typeof effect = Effect.suspend(() =>
      scope.state._tag === "Closed" ? Effect.interruptible(Effect.never) : Effect.sleep("1 second"),
    ).pipe(Effect.andThen(Effect.catchCauseIf(effect, isStorageFailure, () => again)));
    return Effect.catchCauseIf(effect, isStorageFailure, (cause) =>
      Effect.andThen(
        Effect.logWarning("pico/automation cannot use its database, retrying", cause).pipe(
          Effect.provideService(Source, undefined),
        ),
        again,
      ),
    );
  };
