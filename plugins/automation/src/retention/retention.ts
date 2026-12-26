import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Ulid } from "../api.ts";
import type { Engine } from "../engine.ts";
import type { Store } from "../store.ts";

const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

export const timeOf = (ulid: string) => {
  let time = 0;
  for (let at = 0; at < 10; at++) time = time * 32 + alphabet.indexOf(ulid.charAt(at));
  return time;
};

const isUlid = Schema.is(Ulid);

const deleteOld = (store: Store, engine: Engine, days: number) =>
  Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    const cutoff = now - Duration.toMillis(Duration.days(days));
    for (const execution of yield* store.expire(cutoff)) {
      // Its id would run again: pico/automation/start refuses only ids of a time up to the cutoff.
      if (isUlid(execution.id) && timeOf(execution.id) > cutoff) continue;
      yield* engine.remove(execution, cutoff);
      // Lets the executions that run meanwhile take their turn.
      yield* Effect.yieldNow;
    }
  });

// Deletes the executions that ended more than days ago, once a day. It waits a minute first, also after
// the machine slept: a message that Effect delivers late keeps its execution in memory for up to 20 s,
// and an execution that has the idempotency key of a deleted one must not find that one there.
export const runRetention = (store: Store, engine: Engine, days: number) =>
  Effect.sleep("1 minute").pipe(
    Effect.andThen(deleteOld(store, engine, days)),
    Effect.catchCause((cause) =>
      Effect.logError("pico/automation could not delete its old executions", cause),
    ),
    Effect.andThen(Effect.sleep("1 day")),
    Effect.forever,
  );
