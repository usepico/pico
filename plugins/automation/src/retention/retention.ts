import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import type { Engine } from "../engine.ts";
import type { Store } from "../store.ts";
import { timeOf } from "./id-time.ts";

const deleteOld = (store: Store, engine: Engine, days: number) =>
  Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    const cutoff = now - Duration.toMillis(Duration.days(days));
    for (const execution of yield* store.old(cutoff)) {
      // Once it is deleted, pico/automation/start refuses every id made up to the time in its own, which
      // may lie ahead.
      const time = timeOf(execution.id);
      if (time !== null && time > cutoff) continue;
      yield* engine.remove(execution, cutoff);
      // Lets the executions that run meanwhile take their turn.
      yield* Effect.yieldNow;
    }
  });

// Deletes the executions that ended more than days ago, once a day. It waits a minute first, also after
// the machine slept: a message that Effect delivers late keeps its execution in memory for up to 20 s,
// and an execution that has the idempotency key of a deleted one must not find that one there.
export const runRetention = (store: Store, engine: Engine, days: Effect.Effect<number>) =>
  Effect.sleep("1 minute").pipe(
    Effect.andThen(Effect.flatMap(days, (current) => deleteOld(store, engine, current))),
    Effect.catchCause((cause) =>
      Effect.logError("pico/automation could not delete its old executions", cause),
    ),
    Effect.andThen(Effect.sleep("1 day")),
    Effect.forever,
  );
