import { describe, expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import { automation } from "@usepico/automation";
import { Actions } from "@usepico/kernel-api";
import { AutomationApi } from "@usepico/automation/api";
import { jobs } from "@usepico/jobs";
import { JobId, JobsApi } from "@usepico/jobs/api";
import type { Script } from "@usepico/kernel/testing";
import { newUlid } from "@usepico/ulid";
import {
  around,
  create,
  executions,
  hold,
  jobStates,
  livePico,
  noticed,
  type Options,
  pico,
  ran,
  release,
  S1,
  say,
  settled,
  tempDir,
  testing,
} from "../test/pico.ts";

const check = "acme/ci/check";

// Without those of its cron, which run meanwhile.
const started = Effect.map(executions, (all) => all.filter(({ id }) => !id.includes("@")));
const didFor = (dir: string) =>
  Effect.map(ran(dir), (lines) => lines.filter((line) => line.endsWith("pico")));
const cut = 'automation_start {"automation":"acme/ci/check","payload":{"repo":"pico"}}';

const jobRuns = (dir: string) =>
  Effect.gen(function* () {
    yield* say(cut);
    yield* testing(dir, "pico");
    while ((yield* jobStates()).length === 0) yield* Effect.sleep("10 millis");
  });

// Starts an execution as another plugin does, which is deleted later.
const another = Effect.gen(function* () {
  yield* Actions.call(AutomationApi.actions.start, {
    id: yield* newUlid,
    automation: "acme/ci/log",
    payload: { text: "a", times: 1 },
  });
});

interface Point {
  readonly script: (dir: string, called: Effect.Effect<void>) => Script<unknown>;
  readonly options: (call: Effect.Effect<unknown>) => Options;
  readonly meanwhile: Script<unknown>;
  readonly jobs: ReadonlyArray<string>;
}

const beforeItsExecution: Point = {
  script: (_dir: string, called: Effect.Effect<void>) => Effect.andThen(say(cut), called),
  options: (call: Effect.Effect<unknown>) => ({
    automation: around(automation, "start", () => Effect.andThen(call, Effect.never)),
  }),
  meanwhile: another,
  jobs: [],
};

// Each stops pico at another point of a job. meanwhile runs while pico/automation-tools is off, and
// jobs are those there once the execution is deleted.
const points = {
  "while its execution runs": {
    script: jobRuns,
    options: () => ({}),
    meanwhile: Effect.void,
    jobs: ["running"],
  },
  "before the job is recorded": {
    script: (dir: string) => Effect.andThen(say(cut), testing(dir, "pico")),
    options: () => ({ jobs: around(jobs, "start", () => Effect.never) }),
    meanwhile: Effect.void,
    jobs: [],
  },
  "before its execution starts, and a later one was deleted": beforeItsExecution,
  "after it was cancelled": {
    script: (dir: string, called: Effect.Effect<void>) =>
      Effect.gen(function* () {
        yield* jobRuns(dir);
        const [job] = yield* jobStates();
        yield* Effect.forkScoped(
          Actions.call(JobsApi.actions.cancel, { job: job?.id ?? "", session: S1 }),
        );
        yield* called;
      }),
    options: (call: Effect.Effect<unknown>) => ({
      jobs: around(jobs, "finish", () => Effect.andThen(call, Effect.never)),
    }),
    meanwhile: Effect.void,
    jobs: ["running"],
  },
} satisfies Record<string, Point>;

// Stops pico at a point of a job, and starts it 95 days later. Answers what was there before
// pico/automation-tools was on again, and after.
const after95Days = ({ script, options, meanwhile }: Point) =>
  Effect.gen(function* () {
    const dir = yield* tempDir;
    yield* hold(dir);
    const called = yield* Deferred.make<void>();
    // The clock of pico() runs ahead of the disk, and a start gives up after a minute.
    yield* TestClock.withLive(
      livePico(
        dir,
        Effect.andThen(create(), script(dir, Deferred.await(called))),
        options(Deferred.succeed(called, undefined)),
      ),
    );
    yield* release(dir);
    const off = { off: ["automation-tools"] } as const;
    yield* TestClock.withLive(
      livePico(
        dir,
        Effect.gen(function* () {
          yield* meanwhile;
          for (const { id } of yield* started)
            yield* Actions.call(AutomationApi.actions.wait, { execution: id, timeout: 60 });
        }),
        off,
      ),
    );
    const now = yield* TestClock.withLive(Clock.currentTimeMillis);
    yield* TestClock.setTime(now + 95 * 86_400_000);
    const jobsLeft = yield* pico(
      dir,
      Effect.gen(function* () {
        yield* Actions.call(AutomationApi.actions.prune, { olderThanDays: 90 });
        while ((yield* started).length > 0) yield* Effect.sleep("10 millis");
        return (yield* jobStates()).map(({ state }) => state);
      }),
      off,
    );
    const ranBefore = yield* didFor(dir);
    const seen = yield* TestClock.withLive(
      livePico(
        dir,
        Effect.gen(function* () {
          const said = yield* noticed();
          yield* settled(dir);
          return { said, jobs: yield* jobStates(), executions: yield* started };
        }),
      ),
    );
    return { jobsLeft, ranBefore, ranAfter: yield* didFor(dir), ...seen };
  });

describe("a job whose execution was deleted while pico/automation-tools was off", () => {
  for (const [name, point] of Object.entries(points))
    it.effect(
      `ends with what is known, and runs nothing again: pico stopped ${name}`,
      () =>
        Effect.gen(function* () {
          const seen = yield* after95Days(point);
          const id = JobId.make(seen.jobs[0]?.id ?? "");
          expect(seen).toEqual({
            jobsLeft: point.jobs,
            ranBefore: seen.ranBefore,
            ranAfter: seen.ranBefore,
            said: [
              `"${check}" failed (pico/automation-tools, job ${id})\npico/automation has no record of execution ${id}. It deletes old ones, so whether this one ran and how it ended is not known. It was not started again.`,
            ],
            jobs: [{ id, title: check, state: "failed" }],
            executions: [],
          });
        }).pipe(Effect.scoped),
      15_000,
    );
});

describe("a job whose execution had not started when pico stopped", () => {
  it.effect(
    "runs once, however late, when no later execution was deleted",
    () =>
      Effect.gen(function* () {
        const seen = yield* after95Days({ ...beforeItsExecution, meanwhile: Effect.void });
        const id = JobId.make(seen.jobs[0]?.id ?? "");
        expect(seen).toMatchObject({
          ranBefore: [],
          ranAfter: ["locked pico", "testing pico"],
          jobs: [{ id, title: check, state: "done" }],
          executions: [{ id, automation: check, status: "succeeded" }],
        });
      }).pipe(Effect.scoped),
    15_000,
  );
});
