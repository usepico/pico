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

// Each stops pico at another point of a job. jobs are those there once the execution is deleted.
const points = {
  "while its execution runs": {
    script: jobRuns,
    options: () => ({}),
    jobs: ["running"],
  },
  "before the job is recorded": {
    script: (dir: string) => Effect.andThen(say(cut), testing(dir, "pico")),
    options: () => ({ jobs: around(jobs, "start", () => Effect.never) }),
    jobs: [],
  },
  "before its execution starts": {
    script: (_dir: string, called: Effect.Effect<void>) => Effect.andThen(say(cut), called),
    options: (call: Effect.Effect<unknown>) => ({
      automation: around(automation, "start", () => Effect.andThen(call, Effect.never)),
    }),
    jobs: [],
  },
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
    jobs: ["running"],
  },
} satisfies Record<
  string,
  {
    readonly script: (dir: string, called: Effect.Effect<void>) => unknown;
    readonly options: (call: Effect.Effect<unknown>) => Options;
    readonly jobs: ReadonlyArray<string>;
  }
>;

describe("a job whose execution was deleted while pico/automation-tools was off", () => {
  for (const [point, { script, options, jobs: kept }] of Object.entries(points))
    it.effect(
      `ends with what is known, and runs nothing again: pico stopped ${point}`,
      () =>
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
                for (const { id } of yield* started)
                  yield* Actions.call(AutomationApi.actions.wait, { execution: id, timeout: 60 });
              }),
              off,
            ),
          );
          const now = yield* TestClock.withLive(Clock.currentTimeMillis);
          yield* TestClock.setTime(now + 95 * 86_400_000);
          const left = yield* pico(
            dir,
            Effect.gen(function* () {
              yield* TestClock.adjust("2 minutes");
              while ((yield* started).length > 0) yield* Effect.sleep("10 millis");
              return (yield* jobStates()).map(({ state }) => state);
            }),
            off,
          );
          const before = yield* didFor(dir);
          const seen = yield* TestClock.withLive(
            livePico(
              dir,
              Effect.gen(function* () {
                const said = yield* noticed();
                yield* settled(dir);
                return { said, jobs: yield* jobStates(), all: yield* started };
              }),
            ),
          );
          expect(left).toEqual(kept);
          const id = JobId.make(seen.jobs[0]?.id ?? "");
          expect(seen).toEqual({
            said: [
              `job ${id} failed: pico/automation-tools "${check}"\npico/automation has no record of execution ${id}. It deletes old ones, so whether this one ran and how it ended is not known. It was not started again.`,
            ],
            jobs: [{ id, title: check, state: "failed" }],
            all: [],
          });
          expect(yield* didFor(dir)).toEqual(before);
        }).pipe(Effect.scoped),
      15_000,
    );
});
