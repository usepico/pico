import { describe, expect, it } from "@effect/vitest";
import type * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import { automation } from "@usepico/automation";
import { Actions, type Uses } from "@usepico/kernel-api";
import { jobs } from "@usepico/jobs";
import { JobsApi } from "@usepico/jobs/api";
import { LoopApi } from "@usepico/loop/api";
import { TranscriptApi } from "@usepico/transcript/api";
import { AutomationApi } from "@usepico/automation/api";
import { KillPoint } from "../test/kill-points.ts";
import {
  around,
  create,
  executions,
  hold,
  idIn,
  jobStates,
  noticed,
  notices,
  livePico,
  release,
  S1,
  say,
  settled,
  tempDir,
  testing,
  use,
} from "../test/pico.ts";

const check = "acme/ci/check";
const start = { automation: check, payload: { repo: "pico" } };

const report = Effect.gen(function* () {
  return { jobs: yield* jobStates(), all: yield* executions, notices: yield* notices() };
});

const doneOnce = (id: string) => ({
  jobs: [{ id, title: check, state: "done" }],
  all: [{ id, automation: check, status: "succeeded" }],
  notices: [
    `"${check}" done (pico/automation-tools, job ${id})\nresult: {\n  "repo": "pico",\n  "tests": "green"\n}`,
  ],
});

// Has a session's model start acme/ci/check in a pico that is killed at point, then starts pico again.
const killed = (point: KillPoint) =>
  Effect.gen(function* () {
    const dir = yield* tempDir;
    const child = Bun.spawn(
      [process.execPath, `${import.meta.dirname}/../test/host.ts`, dir, point],
      { stdio: ["ignore", "ignore", "ignore"] },
    );
    yield* Effect.addFinalizer(() => Effect.sync(() => child.kill("SIGKILL")));
    yield* Effect.promise(() => child.exited);
    if (point === "while the execution runs") yield* release(dir);
    const seen = yield* livePico(
      dir,
      Effect.gen(function* () {
        yield* noticed();
        yield* settled(dir);
        return yield* report;
      }),
    );
    return { signal: child.signalCode, seen };
  }).pipe(Effect.scoped);

describe("after pico was killed", () => {
  it.live(
    "at any point from the start of an execution to its report, the execution runs once, its job is done and one notice arrives",
    () =>
      Effect.gen(function* () {
        const all = yield* Effect.forEach(KillPoint.literals, killed, { concurrency: 3 });
        for (const { signal, seen } of all) {
          expect(signal).toBe("SIGKILL");
          expect(seen).toEqual(doneOnce(seen.all[0]?.id ?? ""));
        }
      }),
    30_000,
  );
});

describe("after a stop of pico", () => {
  it.live(
    "an execution that ended while pico/automation-tools was off is reported once when it is on again",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        yield* hold(dir);
        const id = yield* livePico(
          dir,
          Effect.gen(function* () {
            yield* create();
            const { text } = yield* use("automation_start", start);
            yield* testing(dir, "pico");
            return idIn(text);
          }),
        );
        yield* release(dir);
        const off = yield* livePico(
          dir,
          Effect.andThen(
            Actions.call(AutomationApi.actions.wait, { execution: id, timeout: 60 }),
            report,
          ),
          { off: ["automation-tools"] },
        );
        const on = yield* livePico(
          dir,
          Effect.gen(function* () {
            yield* noticed();
            yield* settled(dir);
            return yield* report;
          }),
        );
        expect(off).toEqual({
          ...doneOnce(id),
          jobs: [{ id, title: check, state: "running" }],
          notices: [],
        });
        expect(on).toEqual(doneOnce(id));
      }).pipe(Effect.scoped),
  );

  it.live("a start it cut goes on when pico is on again, and is not undone", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      yield* hold(dir);
      const called = yield* Deferred.make<void>();
      yield* livePico(
        dir,
        Effect.gen(function* () {
          yield* create();
          yield* say('automation_start {"automation":"acme/ci/check","payload":{"repo":"pico"}}');
          yield* Deferred.await(called);
        }),
        {
          automation: around(automation, "start", () =>
            Effect.andThen(Deferred.succeed(called, undefined), Effect.never),
          ),
        },
      );
      const seen = yield* livePico(
        dir,
        Effect.gen(function* () {
          yield* noticed();
          yield* settled(dir);
          return yield* report;
        }),
        // By the wait, a start that was to be undone has been interrupted.
        { automation: around(automation, "wait", (run) => Effect.andThen(release(dir), run)) },
      );
      expect(seen).toEqual(doneOnce(seen.all[0]?.id ?? ""));
    }).pipe(Effect.scoped),
  );

  it.live(
    "a job that pico stopped before recording gets the place of the tool call, not of a message sent after it",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const called = yield* Deferred.make<void>();
        let services:
          | Context.Context<Actions | Uses<typeof LoopApi.name> | Uses<typeof TranscriptApi.name>>
          | undefined;
        let place: number | null | undefined;
        let sent: number | undefined;
        const moved = Effect.gen(function* () {
          place = (yield* Actions.call(TranscriptApi.actions.read, { session: S1, limit: 1 })).last;
          const written = yield* say("B");
          sent = written._tag === "Sent" ? written.seq : undefined;
          yield* Deferred.succeed(called, undefined);
          return yield* Effect.never;
        });
        yield* livePico(
          dir,
          Effect.gen(function* () {
            services = yield* Effect.context<
              Actions | Uses<typeof LoopApi.name> | Uses<typeof TranscriptApi.name>
            >();
            yield* create();
            yield* say('automation_start {"automation":"acme/ci/check","payload":{"repo":"pico"}}');
            yield* Deferred.await(called);
          }),
          {
            jobs: around(jobs, "start", () =>
              Effect.suspend(() =>
                services === undefined
                  ? Effect.die("the script has not started")
                  : Effect.provideContext(moved, services),
              ),
            ),
          },
        );
        const starts = yield* livePico(
          dir,
          Effect.gen(function* () {
            yield* noticed();
            yield* settled(dir);
            return (yield* Actions.call(JobsApi.actions.list, { session: S1 })).jobs.map(
              (job) => job.start,
            );
          }),
        );
        expect(starts).toStrictEqual([place]);
        expect(place).toBeLessThan(sent ?? 0);
      }).pipe(Effect.scoped),
  );
});
