import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import type { Engine } from "../engine.ts";
import type { Store } from "../store.ts";
import { timeOf } from "./id-time.ts";

// An entity that Effect loads for a late message stays in memory for 10 s idle, which its reaper checks
// every 5 s.
const lateMessageWait = Duration.toMillis(Duration.seconds(30));
// How far the clock may run ahead of a sleep before the machine is taken to have slept meanwhile.
const sleepSlack = Duration.toMillis(Duration.seconds(5));

// Waits until a message that Effect delivers late has left its execution's entity. An execution that
// has the idempotency key of a deleted one must not find that entity. A timer stands still while the
// machine sleeps, and a wake delivers what came due, so a clock that ran ahead of the timer starts
// the wait again.
const lateMessagesGone = Effect.gen(function* () {
  while (true) {
    const before = yield* Clock.currentTimeMillis;
    yield* Effect.sleep(lateMessageWait);
    if ((yield* Clock.currentTimeMillis) - before <= lateMessageWait + sleepSlack) return;
  }
});

// Deletes the executions that ended more than days ago, one at a time, and counts those it deleted.
export const prune = (store: Store, engine: Engine, days: number) =>
  Effect.gen(function* () {
    const cutoff = (yield* Clock.currentTimeMillis) - Duration.toMillis(Duration.days(days));
    if ((yield* store.old(cutoff)).length === 0) return 0;
    yield* lateMessagesGone;
    let deleted = 0;
    for (const execution of yield* store.old(cutoff)) {
      // Once it is deleted, pico/automation/start refuses every id made up to the time in its own, which
      // may lie ahead.
      const time = timeOf(execution.id);
      if (time !== null && time > cutoff) continue;
      if (yield* engine.remove(execution, cutoff)) deleted++;
      // Lets the executions that run meanwhile take their turn.
      yield* Effect.yieldNow;
    }
    return deleted;
  });
