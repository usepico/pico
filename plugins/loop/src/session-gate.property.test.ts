import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import * as Scheduler from "effect/Scheduler";
import { SessionId } from "@usepico/transcript/api";
import { property, withRerunHint } from "@usepico/kernel/testing";
import { sessionGates } from "@usepico/loop/testing";

const session = SessionId.make("01KDVDNA006WS0A7AS7VS1T4T1");

const which = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 22 }));
const Step = Schema.Union([
  Schema.TaggedStruct("start", {}),
  Schema.TaggedStruct("start", {}),
  Schema.TaggedStruct("finish", {}),
  Schema.TaggedStruct("giveUp", { which }),
]);
const part = Schema.Array(Step).check(Schema.isMaxLength(6));
const steps = Schema.Tuple([part, part, part, part]);

const label = (step: typeof Step.Type) =>
  step._tag === "giveUp" ? `giveUp(${step.which})` : step._tag;

const maxTurns = 100;

// Fibers of the gate run on a scheduler that queues their wake-ups, so a step ends when nothing is queued.
const queue = () => {
  const queued = new Set<() => void>();
  const scheduler = new Scheduler.MixedScheduler("async", (run) => {
    queued.add(run);
    return () => queued.delete(run);
  });
  const settle = Effect.sync(() => {
    for (let turns = 0; queued.size > 0; turns += 1) {
      if (turns >= maxTurns)
        throw new Error(`the gate does not settle after ${maxTurns} queue turns`);
      const next = queued.values().next().value;
      if (next === undefined) break;
      queued.delete(next);
      next();
    }
  });
  return { scheduler, settle };
};

const play = (all: ReadonlyArray<typeof Step.Type>) =>
  Effect.gen(function* () {
    const { scheduler, settle } = queue();
    const gates = sessionGates<void, never, never>((effect) =>
      Effect.asVoid(Effect.forkDetach(effect)),
    );
    const inside: Array<number> = [];
    const calls: Array<{ id: number; done: Deferred.Deferred<void>; fiber: Fiber.Fiber<void> }> =
      [];
    let id = 0;
    const history: Array<string> = [];
    for (const step of all) {
      history.push(label(step));
      if (step._tag === "start") {
        const me = (id += 1);
        const done = yield* Deferred.make<void>();
        const work = Effect.acquireUseRelease(
          Effect.sync(() => inside.push(me)),
          () => Deferred.await(done),
          () => Effect.sync(() => inside.splice(inside.indexOf(me), 1)),
        );
        const fiber = yield* Effect.forkDetach(
          gates.alone(session, work).pipe(Effect.provideService(Scheduler.Scheduler, scheduler)),
          { startImmediately: true },
        );
        calls.push({ id: me, done, fiber });
      } else if (step._tag === "finish") {
        const [first] = calls.splice(0, 1);
        if (first !== undefined) yield* Deferred.succeed(first.done, undefined);
      } else if (calls.length > 1) {
        const [waiter] = calls.splice(1 + (step.which % (calls.length - 1)), 1);
        if (waiter !== undefined) waiter.fiber.interruptUnsafe();
      }
      yield* settle;
      expect(inside, history.join(", ")).toStrictEqual(calls.slice(0, 1).map((call) => call.id));
    }
    return true;
  });

describe("the session gate", () => {
  it.effect.prop(
    "runs the calls of one session one at a time, in the order they came",
    [steps],
    withRerunHint(([parts]) => play(parts.flat())),
    property({ runs: 100, dailyRuns: 2_000, size: 30 }),
  );
});
