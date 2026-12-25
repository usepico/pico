import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import type { Script } from "@usepico/kernel/testing";
import { Actions } from "@usepico/kernel-api";
import { jobs } from "@usepico/jobs";
import { LoopApi } from "@usepico/loop/api";
import type { SessionId } from "@usepico/transcript/api";
import {
  answer,
  archive,
  I2,
  jobsOf,
  makeGate,
  R1,
  type ScriptedModels,
  runEnds,
  scriptedModels,
  spawnVia,
  started,
  tempDir,
  text,
  until,
} from "../test/sessions.ts";
import {
  asUi,
  begin,
  end,
  lastRunEnded,
  seqOf,
  settled,
  spawnedBy,
  settledInASecond,
} from "../test/settled.ts";

const testsFailed = { _tag: "Settled", end: { _tag: "Done" }, reply: "2 tests fail" };

// pico/jobs, except that each start from pico/sessions of a job for a child's later run, the second
// start and those after it, completes the gate's reached and waits for its release.
const gatedLaterStarts = (gate: Effect.Success<typeof makeGate>): typeof jobs => {
  const seen = new Set<string>();
  return {
    ...jobs,
    setup: (settings) =>
      Effect.map(jobs.setup(settings), (handlers) => ({
        ...handlers,
        start: {
          run: (input, call) =>
            Effect.suspend(() => {
              if (call.by !== "pico/sessions") return handlers.start.run(input, call);
              seen.add(input.id);
              return seen.size < 2
                ? handlers.start.run(input, call)
                : Deferred.succeed(gate.reached, undefined).pipe(
                    Effect.andThen(Deferred.await(gate.release)),
                    Effect.andThen(handlers.start.run(input, call)),
                  );
            }),
        },
      })),
  };
};

const ownWorkDone = (session: SessionId) =>
  Effect.zipWith(
    lastRunEnded(session),
    jobsOf(session),
    (ended, { jobs }) => ended && jobs.every(({ state }) => state !== "running"),
  );

// Sends R1 a message, calls settled for it, and starts a child of R1. Leaves both sessions with no
// open run and R1 with no running job, while the child's own job W1 runs.
const childWaitsForItsJob = (models: ScriptedModels, dir: string) =>
  Effect.gen(function* () {
    const after = yield* seqOf(started(R1, dir));
    const waiting = yield* Effect.forkChild(settled(after));
    const child = yield* spawnedBy(R1, dir);
    yield* begin(child);
    yield* answer(models, R1, text("等着"));
    yield* until(R1, runEnds(1));
    yield* answer(models, child, text("tests are running"));
    yield* answer(models, R1, text("好"));
    yield* until(R1, runEnds(2));
    return { after, child, waiting };
  });

describe("settled of a parent", () => {
  it.effect(
    "waits for the job of its idle child, for the child's run that reads the job's report, and for its own run that reads the child's report, also while pico/sessions has not started the job that brings that report",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const start = yield* makeGate;
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            const after = yield* seqOf(started(R1, dir));
            const waiting = yield* Effect.forkChild(settled(after));
            const { child } = yield* spawnVia(models, R1, { prompt: "Run the tests", cwd: dir });
            if (child === undefined) return yield* Effect.die("no child");
            yield* begin(child);
            yield* answer(models, R1, text("等着"));
            yield* until(R1, runEnds(1));
            yield* answer(models, child, text("tests are running"));
            yield* answer(models, R1, text("好"));
            yield* until(R1, runEnds(2));
            const parentDone = yield* ownWorkDone(R1);
            const jobRuns = yield* settledInASecond(after);
            yield* end("2 tests fail");
            yield* Deferred.await(start.reached);
            yield* answer(models, child, text("2 tests fail"));
            yield* until(child, runEnds(2));
            const bothDone = (yield* ownWorkDone(R1)) && (yield* ownWorkDone(child));
            const reportNotStarted = yield* settledInASecond(after);
            yield* Deferred.succeed(start.release, undefined);
            const request = yield* models.next(R1);
            const early = waiting.pollUnsafe();
            yield* Deferred.succeed(request.answer, text("2 tests fail"));
            return {
              parentDone,
              jobRuns,
              bothDone,
              reportNotStarted,
              early,
              answered: yield* Fiber.join(waiting),
            };
          }),
          { jobs: gatedLaterStarts(start) },
        );
        expect(seen).toStrictEqual({
          parentDone: true,
          jobRuns: { _tag: "TimedOut" },
          bothDone: true,
          reportNotStarted: { _tag: "TimedOut" },
          early: undefined,
          answered: testsFailed,
        });
      }).pipe(Effect.scoped),
  );

  it.effect("waits for the job of a child's idle child, until that child is archived", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const models = yield* scriptedModels;
      const seen = yield* asUi(
        dir,
        models,
        Effect.gen(function* () {
          const after = yield* seqOf(started(R1, dir));
          const child = yield* spawnedBy(R1, dir);
          const grandchild = yield* spawnedBy(child, dir);
          yield* begin(grandchild);
          yield* answer(models, R1, text("等着"));
          yield* answer(models, child, text("等着"));
          yield* answer(models, R1, text("好"));
          yield* until(R1, runEnds(2));
          yield* answer(models, grandchild, text("tests are running"));
          yield* answer(models, child, text("好"));
          yield* answer(models, R1, text("好"));
          yield* until(R1, runEnds(3));
          const waiting = yield* Effect.forkChild(settled(after));
          const othersDone = (yield* ownWorkDone(R1)) && (yield* ownWorkDone(child));
          const jobRuns = yield* settledInASecond(after);
          yield* archive(grandchild);
          return { othersDone, jobRuns, answered: yield* Fiber.join(waiting) };
        }),
      );
      expect(seen).toStrictEqual({
        othersDone: true,
        jobRuns: { _tag: "TimedOut" },
        answered: { _tag: "Settled", end: { _tag: "Done" }, reply: "好" },
      });
    }).pipe(Effect.scoped),
  );

  it.effect(
    "does not wait for the job of a child that was archived or whose last run was interrupted",
    () =>
      Effect.gen(function* () {
        const settledAfter = (
          leaves: (child: SessionId, models: ScriptedModels) => Script<unknown>,
        ) =>
          Effect.gen(function* () {
            const dir = yield* tempDir;
            const models = yield* scriptedModels;
            return yield* asUi(
              dir,
              models,
              Effect.gen(function* () {
                const { after, child, waiting } = yield* childWaitsForItsJob(models, dir);
                const jobRuns = yield* settledInASecond(after);
                yield* leaves(child, models);
                const answered = yield* Fiber.join(waiting);
                const states = (yield* jobsOf(child)).jobs.map(({ state }) => state);
                return { jobRuns, answered, states };
              }),
            );
          });
        const seen = [
          yield* settledAfter((child) => archive(child)),
          yield* settledAfter((child, models) =>
            Effect.gen(function* () {
              yield* Actions.call(LoopApi.actions.send, { session: child, id: I2, text: "停" });
              yield* models.next(child);
              yield* Actions.call(LoopApi.actions.interrupt, { session: child });
              yield* answer(models, R1, text("好的"));
            }),
          ),
        ];
        const jobRuns = { _tag: "TimedOut" };
        const done = { _tag: "Settled", end: { _tag: "Done" } };
        expect(seen).toStrictEqual([
          { jobRuns, answered: { ...done, reply: "好" }, states: ["running"] },
          { jobRuns, answered: { ...done, reply: "好的" }, states: ["running"] },
        ]);
      }).pipe(Effect.scoped),
  );
});
