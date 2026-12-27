import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Activity from "effect/workflow/Activity";
import * as WorkflowEngine from "effect/workflow/WorkflowEngine";
import type { Retried } from "./retried.ts";
import { SlotOptions, type Slots } from "./slots.ts";
import type { Store } from "./store.ts";

// The executions that wait for a slot. One whose automation is not among automations is passed over.
export const openLine = (
  scope: Scope.Scope,
  store: Store,
  retried: Retried,
  groups: Effect.Effect<ReadonlyMap<string, number>>,
  automations: ReadonlyArray<string>,
) => {
  let freed = Deferred.makeUnsafe<void>();
  const freeing = (write: Effect.Effect<unknown>) =>
    Effect.ensuring(
      retried(write),
      Effect.sync(() => {
        Deferred.doneUnsafe(freed, Effect.void);
        freed = Deferred.makeUnsafe();
      }),
    );
  const slot: Slots["Service"]["slot"] = (name, options, work) =>
    Effect.gen(function* () {
      const { group, priority = 0 } = yield* Effect.orDie(
        Schema.decodeEffect(SlotOptions)(options),
      );
      const instance = yield* WorkflowEngine.WorkflowInstance;
      const { executionId: execution } = instance;
      const attempt = yield* Activity.CurrentAttempt;
      const asked = { execution, name, attempt, group, priority };
      const enter = Effect.gen(function* () {
        const at = yield* Clock.currentTimeMillis;
        return yield* store.enterSlot(asked, yield* groups, automations, at);
      });
      // After a stop of pico or a suspension the body asks again and needs its place, unless its
      // execution is interrupted: that one is replayed only to undo its steps.
      const leaveLine = Effect.gen(function* () {
        if (scope.state._tag === "Closed") return;
        if (instance.suspended && !(yield* retried(store.isInterrupting(execution)))) return;
        yield* freeing(store.leaveLine(asked));
      });
      yield* Activity.make({
        name: `wait for slot ${name}`,
        execute: Effect.gen(function* () {
          while (true) {
            // Taken before it looks, so that a slot freed meanwhile wakes it.
            const next = freed;
            if (yield* retried(enter)) return;
            yield* Deferred.await(next);
          }
        }),
      }).pipe(Effect.onInterrupt(() => leaveLine));
      const result = yield* work;
      // Only after a success: an interrupt is also how a body suspends and how pico stops, and the
      // compensations of a failed one still need the slot.
      yield* freeing(store.leaveSlot(asked));
      return result;
    });
  return { slot, freeing };
};
