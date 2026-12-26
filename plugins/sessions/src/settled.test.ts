import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import { ActionFailed, Actions } from "@usepico/kernel-api";
import { jobs } from "@usepico/jobs";
import { LoopApi } from "@usepico/loop/api";
import {
  answer,
  calls,
  I2,
  I3,
  jobsOf,
  makeGate,
  R1,
  readAll,
  refuse,
  runEnds,
  type ScriptedModels,
  scriptedModels,
  started,
  tempDir,
  text,
  until,
} from "../test/sessions.ts";
import {
  asUi,
  begin,
  end,
  gatedNotify,
  lastRunEnded,
  replacedNotify,
  seqOf,
  settled,
  slowNotifyAnswer,
  settledInASecond,
  quiet,
} from "../test/settled.ts";

// Sends R1 a message, whose run starts job W1 and ends with "tests are running"; answers the
// message's seq.
const repliedWhileJobRuns = (models: ScriptedModels, dir: string) =>
  Effect.gen(function* () {
    const after = yield* seqOf(started(R1, dir));
    yield* begin(R1);
    yield* answer(models, R1, text("tests are running"));
    yield* until(R1, runEnds(1));
    return after;
  });

const noJobRuns = Effect.map(jobsOf(R1), ({ jobs }) =>
  jobs.every(({ state }) => state !== "running"),
);

// pico/jobs, except that the second read of pending, the one settled makes when it first looks,
// completes the gate's reached and waits for its release.
const gatedSecondPending = (gate: Effect.Success<typeof makeGate>): typeof jobs => {
  let reads = 0;
  return {
    ...jobs,
    setup: (settings) =>
      Effect.map(jobs.setup(settings), (handlers) => ({
        ...handlers,
        pending: {
          run: (input, call) =>
            Effect.suspend(() => {
              reads += 1;
              const read = handlers.pending.run(input, call);
              return reads === 2
                ? Deferred.succeed(gate.reached, undefined).pipe(
                    Effect.andThen(Deferred.await(gate.release)),
                    Effect.andThen(read),
                  )
                : read;
            }),
        },
      })),
  };
};

const testsFailed = { _tag: "Settled", end: { _tag: "Done" }, reply: "2 tests fail" };

describe("settled", () => {
  it.effect(
    "waits past a run that ended while its job runs, past the job's end until its report arrives, and past the open run that reads the report, then answers with that run's reply, and again when called later",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const notify = yield* makeGate;
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            const after = yield* repliedWhileJobRuns(models, dir);
            const waiting = yield* Effect.forkChild(settled(after));
            const jobRuns = yield* settledInASecond(after);
            const ending = yield* Effect.forkChild(end("2 tests fail"));
            yield* Deferred.await(notify.reached);
            const simplerRule = (yield* lastRunEnded(R1)) && (yield* noJobRuns);
            const reportOnItsWay = yield* settledInASecond(after);
            yield* Deferred.succeed(notify.release, undefined);
            yield* Fiber.join(ending);
            const request = yield* models.next(R1);
            const reportRead = yield* settledInASecond(after);
            const early = waiting.pollUnsafe();
            yield* Deferred.succeed(request.answer, text("2 tests fail"));
            const answered = yield* Fiber.join(waiting);
            return {
              waits: [jobRuns, reportOnItsWay, reportRead],
              simplerRule,
              early,
              answered,
              later: yield* settled(after),
            };
          }),
          { loop: gatedNotify(notify) },
        );
        expect(seen).toStrictEqual({
          waits: [{ _tag: "TimedOut" }, { _tag: "TimedOut" }, { _tag: "TimedOut" }],
          simplerRule: true,
          early: undefined,
          answered: testsFailed,
          later: testsFailed,
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "called again after pico stopped between a job's end and its report, waits for the final reply",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const before = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            const after = yield* repliedWhileJobRuns(models, dir);
            yield* end("2 tests fail");
            return { after, simplerRule: (yield* lastRunEnded(R1)) && (yield* noJobRuns) };
          }),
          { loop: replacedNotify(() => () => ActionFailed.failed("pico is stopping")) },
        );
        const again = yield* scriptedModels;
        const seen = yield* asUi(
          dir,
          again,
          Effect.gen(function* () {
            const waiting = yield* Effect.forkChild(settled(before.after));
            const request = yield* again.next(R1);
            const early = yield* settledInASecond(before.after);
            yield* Deferred.succeed(request.answer, text("2 tests fail"));
            return { early, answered: yield* Fiber.join(waiting) };
          }),
        );
        expect(before.simplerRule).toBe(true);
        expect(seen).toStrictEqual({ early: { _tag: "TimedOut" }, answered: testsFailed });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "answers Interrupted at once when the run is interrupted while its job runs, until another message opens a run, and leaves out a reply written before the model read the message",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            const first = yield* seqOf(started(R1, dir));
            yield* begin(R1);
            const request = yield* models.next(R1);
            const second = yield* seqOf(
              Actions.call(LoopApi.actions.send, { session: R1, id: I2, text: "只跑单元测试" }),
            );
            const waiting = yield* Effect.forkChild(settled(second));
            yield* Deferred.succeed(request.answer, {
              ...text("先看一下"),
              content: [...text("先看一下").content, ...calls("read", {}).content],
            });
            yield* models.next(R1);
            yield* Actions.call(LoopApi.actions.interrupt, { session: R1 });
            const waited = yield* Fiber.join(waiting);
            const ofFirst = yield* settled(first);
            const jobs = (yield* jobsOf(R1)).jobs.map(({ state }) => state);
            yield* Actions.call(LoopApi.actions.send, { session: R1, id: I3, text: "继续" });
            return { waited, ofFirst, jobs, runOpen: yield* settledInASecond(first) };
          }),
        );
        expect(seen).toStrictEqual({
          waited: { _tag: "Settled", end: { _tag: "Interrupted" }, reply: null },
          ofFirst: { _tag: "Settled", end: { _tag: "Interrupted" }, reply: "先看一下" },
          jobs: ["running"],
          runOpen: { _tag: "TimedOut" },
        });
      }).pipe(Effect.scoped),
  );

  it.effect("answers Interrupted when the run is interrupted before it read the message", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const models = yield* scriptedModels;
      const seen = yield* asUi(
        dir,
        models,
        Effect.gen(function* () {
          yield* started(R1, dir);
          yield* models.next(R1);
          const after = yield* seqOf(
            Actions.call(LoopApi.actions.send, { session: R1, id: I2, text: "只跑单元测试" }),
          );
          const early = yield* settledInASecond(after);
          yield* Actions.call(LoopApi.actions.interrupt, { session: R1 });
          return { early, answered: yield* settledInASecond(after) };
        }),
      );
      expect(seen).toStrictEqual({
        early: { _tag: "TimedOut" },
        answered: { _tag: "Settled", end: { _tag: "Interrupted" }, reply: null },
      });
    }).pipe(Effect.scoped),
  );

  it.effect(
    "answers Failed with the failure pico/loop recorded, and called right after a send waits for that message's run, not the one that ended before",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            const first = yield* seqOf(started(R1, dir));
            yield* refuse(yield* models.next(R1), "overloaded");
            const failed = yield* settled(first);
            const second = yield* seqOf(
              Actions.call(LoopApi.actions.send, { session: R1, id: I2, text: "再试一次" }),
            );
            const early = yield* settledInASecond(second);
            yield* answer(models, R1, text("好了"));
            return {
              failed,
              recorded: (yield* readAll(R1)).find(({ kind }) => kind === "run-end")?.data,
              early,
              answered: yield* settled(second),
            };
          }),
        );
        const failed = { _tag: "Failed", error: "overloaded" };
        expect(seen).toStrictEqual({
          failed: { _tag: "Settled", end: failed, reply: null },
          recorded: failed,
          early: { _tag: "TimedOut" },
          answered: { _tag: "Settled", end: { _tag: "Done" }, reply: "好了" },
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "answers once pico/jobs records a report as delivered, when that comes after the run that read the report ended",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const notify = yield* makeGate;
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            const after = yield* repliedWhileJobRuns(models, dir);
            const waiting = yield* Effect.forkChild(settled(after));
            const ending = yield* Effect.forkChild(end("2 tests fail"));
            yield* answer(models, R1, text("2 tests fail"));
            yield* until(R1, runEnds(2));
            const early = yield* settledInASecond(after);
            yield* Deferred.succeed(notify.release, undefined);
            yield* Fiber.join(ending);
            return { early, answered: yield* Fiber.join(waiting) };
          }),
          { loop: slowNotifyAnswer(notify) },
        );
        expect(seen).toStrictEqual({ early: { _tag: "TimedOut" }, answered: testsFailed });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "waits when the job ends and its report opens a run after settled read the runs and before it read the jobs",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const read = yield* makeGate;
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            const after = yield* repliedWhileJobRuns(models, dir);
            const waiting = yield* Effect.forkChild(settled(after));
            yield* Deferred.await(read.reached);
            yield* end("2 tests fail");
            const request = yield* models.next(R1);
            yield* Deferred.succeed(read.release, undefined);
            const early = yield* settledInASecond(after);
            const answeredEarly = waiting.pollUnsafe();
            yield* Deferred.succeed(request.answer, text("2 tests fail"));
            return { early, answeredEarly, answered: yield* Fiber.join(waiting) };
          }),
          { jobs: gatedSecondPending(read) },
        );
        expect(seen).toStrictEqual({
          early: { _tag: "TimedOut" },
          answeredEarly: undefined,
          answered: testsFailed,
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "answers TimedOut once timeout seconds pass, leaves the job running, reads nothing while nothing happens, and refuses a timeout that is not a whole number of seconds from 1 to 86400",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            const after = yield* repliedWhileJobRuns(models, dir);
            const start = yield* quiet;
            const waiting = yield* Effect.forkChild(settled(after, 6));
            const looked = yield* quiet;
            yield* TestClock.adjust(Duration.seconds(5));
            const idle = (yield* quiet) - looked;
            const early = waiting.pollUnsafe();
            yield* TestClock.adjust(Duration.seconds(1));
            return {
              looked: looked > start,
              idle,
              early,
              answered: yield* Fiber.join(waiting),
              jobs: (yield* jobsOf(R1)).jobs.map(({ state }) => state),
              refused: yield* Effect.forEach([0, 86_401, 1.5], (timeout) =>
                Effect.match(settled(after, timeout), {
                  onFailure: ({ reason }) => reason._tag,
                  onSuccess: ({ _tag }) => _tag,
                }),
              ),
            };
          }),
        );
        expect(seen).toStrictEqual({
          looked: true,
          idle: 0,
          early: undefined,
          answered: { _tag: "TimedOut" },
          jobs: ["running"],
          refused: ["Invalid", "Invalid", "Invalid"],
        });
      }).pipe(Effect.scoped),
  );
});
