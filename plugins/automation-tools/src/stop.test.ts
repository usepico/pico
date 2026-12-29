import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import { automation } from "@usepico/automation";
import { ActionFailed, Actions } from "@usepico/kernel-api";
import { jobs } from "@usepico/jobs";
import { JobId, JobsApi } from "@usepico/jobs/api";
import { LoopApi } from "@usepico/loop/api";
import { AutomationApi } from "@usepico/automation/api";
import type { Script } from "@usepico/kernel/testing";
import { AutomationToolsApi } from "@usepico/automation-tools/api";
import {
  around,
  busy,
  create,
  executionOver,
  executions,
  hold,
  idIn,
  jobStates,
  noticed,
  notices,
  pico,
  type Options,
  ran,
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

// Starts an execution that would run for ever, stops it, and answers what is left once it ended.
const stopped = (stop: (id: string) => Script<unknown>) =>
  Effect.gen(function* () {
    const dir = yield* tempDir;
    yield* hold(dir);
    return yield* pico(
      dir,
      Effect.gen(function* () {
        yield* create();
        const id = idIn((yield* use("automation_start", start)).text);
        yield* testing(dir, "pico");
        yield* stop(id);
        yield* noticed();
        yield* settled(dir);
        return {
          id,
          jobs: yield* jobStates(),
          all: yield* executions,
          notices: yield* notices(),
          ran: yield* ran(dir),
        };
      }),
    );
  }).pipe(Effect.scoped);

const interruptedOnce = (id: string) => ({
  id,
  jobs: [{ id, title: check, state: "cancelled" }],
  all: [{ id, automation: check, status: "interrupted" }],
  notices: [
    `"${check}" cancelled (pico/automation-tools, job ${id})\nThe execution was interrupted.`,
  ],
  ran: ["locked pico", "testing pico", "unlocked pico"],
});

describe("an execution a session started", () => {
  it.effect(
    "is interrupted, and undoes its steps, when its job is cancelled, when it is interrupted by its id, and when the session is archived, and its job ends cancelled with one notice",
    () =>
      Effect.gen(function* () {
        const all = yield* Effect.all(
          [
            stopped((id) =>
              Actions.call(JobsApi.actions.cancel, { job: JobId.make(id), session: S1 }),
            ),
            stopped((id) => use("automation_interrupt", { execution: id })),
            stopped(() => Actions.call(LoopApi.actions.archive, { session: S1, archived: true })),
          ],
          { concurrency: "unbounded" },
        );
        for (const seen of all) expect(seen).toEqual(interruptedOnce(seen.id));
      }),
  );

  it.effect("is let go of when its session is archived and deleted while it runs", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      yield* hold(dir);
      const all = yield* pico(
        dir,
        Effect.gen(function* () {
          yield* create();
          yield* use("automation_start", start);
          yield* testing(dir, "pico");
          yield* Actions.call(LoopApi.actions.archive, { session: S1, archived: true });
          yield* Actions.call(LoopApi.actions.delete, { session: S1 });
          yield* settled(dir);
          return yield* executions;
        }),
      );
      expect(all).toMatchObject([{ status: "interrupted" }]);
    }).pipe(Effect.scoped),
  );
});

const left = (dir: string) =>
  Effect.gen(function* () {
    return {
      jobs: (yield* jobStates()).map(({ state }) => state),
      all: (yield* executions).map(({ status }) => status),
      notices: (yield* notices()).length,
      ran: yield* ran(dir),
    };
  });

const undone = {
  jobs: ["cancelled"],
  all: ["interrupted"],
  notices: 1,
  ran: ["locked pico", "testing pico", "unlocked pico"],
};

const started = `automation_start {"automation":"${check}","payload":{"repo":"pico"}}`;

describe("the stop of an execution whose job is cancelled", () => {
  const cancelled = (
    options: (dir: string) => Options,
    before: (dir: string) => Effect.Effect<void> = () => Effect.void,
  ) =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      yield* hold(dir);
      return yield* pico(
        dir,
        Effect.gen(function* () {
          yield* create();
          const id = idIn((yield* use("automation_start", start)).text);
          yield* testing(dir, "pico");
          yield* before(dir);
          yield* Actions.call(JobsApi.actions.cancel, { job: JobId.make(id), session: S1 });
          yield* noticed();
          yield* settled(dir);
          return yield* left(dir);
        }),
        options(dir),
      );
    }).pipe(Effect.scoped);

  it.effect(
    "is not lost when the plugin's own database is busy",
    () =>
      Effect.gen(function* () {
        expect(yield* cancelled(() => ({}), busy)).toEqual(undone);
      }),
    15_000,
  );

  it.effect(
    "goes on when pico/automation/interrupt fails for longer than pico/jobs waits for it",
    () =>
      Effect.gen(function* () {
        let failures = 0;
        const failing = around(automation, "interrupt", (run) =>
          Effect.suspend(() =>
            ++failures > 6 ? run : Effect.fail(ActionFailed.failed("the database is busy")),
          ),
        );
        expect(yield* cancelled(() => ({ automation: failing }))).toEqual(undone);
      }),
    15_000,
  );
});

describe("a call of automation_start that is stopped before it answers", () => {
  // Stops the call at a moment of pico/automation/start, which goes on once the stop is under way.
  const cut = (
    options: (dir: string, stopped: Effect.Effect<void>) => Options,
    body: "held" | "fast",
  ) =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      if (body === "held") yield* hold(dir);
      const called = yield* Deferred.make<void>();
      const asked = yield* Deferred.make<void>();
      const { automation: own = automation, ...rest } = options(
        dir,
        Effect.andThen(Deferred.succeed(called, undefined), Deferred.await(asked)),
      );
      return yield* pico(
        dir,
        Effect.gen(function* () {
          yield* create();
          yield* say(started);
          yield* Deferred.await(called);
          yield* Actions.call(LoopApi.actions.interrupt, { session: S1 });
          yield* settled(dir);
          return yield* left(dir);
        }),
        {
          ...rest,
          automation: around(own, "interrupt", (run) =>
            Effect.tap(run, () => Deferred.succeed(asked, undefined)),
          ),
        },
      );
    }).pipe(Effect.scoped);

  it.effect("leaves no execution and no job when the execution had not begun", () =>
    Effect.gen(function* () {
      let failed = false;
      const seen = yield* cut(
        (_, stopped) => ({
          automation: around(automation, "start", (run) =>
            Effect.suspend(() => {
              if (failed) return run;
              failed = true;
              return Effect.andThen(
                stopped,
                Effect.fail(ActionFailed.failed("the database is busy")),
              );
            }),
          ),
        }),
        "fast",
      );
      expect(seen).toEqual({ jobs: [], all: [], notices: 0, ran: [] });
    }),
  );

  it.effect(
    "leaves its execution interrupted and its job cancelled when the execution begins during the stop, also when the job is recorded late",
    () =>
      Effect.gen(function* () {
        const seen = yield* cut(
          (dir, stopped) => ({
            automation: around(automation, "start", (run) => Effect.andThen(stopped, run)),
            jobs: around(jobs, "start", (run) =>
              release(dir).pipe(Effect.andThen(executionOver(dir)), Effect.andThen(run)),
            ),
          }),
          "held",
        );
        expect(seen).toMatchObject({ jobs: ["cancelled"], all: ["interrupted"], notices: 1 });
      }),
  );

  it.effect(
    "leaves its execution interrupted and its job cancelled when the execution had begun",
    () =>
      Effect.gen(function* () {
        const seen = yield* cut(
          (dir, stopped) => ({
            automation: around(automation, "start", (run) =>
              run.pipe(
                Effect.tap(() => testing(dir, "pico")),
                Effect.tap(() => stopped),
              ),
            ),
          }),
          "held",
        );
        expect(seen).toEqual(undone);
      }),
  );

  it.effect("is undone after a restart when pico stopped before the interrupt", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      yield* hold(dir);
      const called = yield* Deferred.make<void>();
      const asked = yield* Deferred.make<void>();
      const late = around(automation, "start", (run) =>
        run.pipe(
          Effect.tap(() => testing(dir, "pico")),
          Effect.tap(() => Deferred.succeed(called, undefined)),
          Effect.andThen(Effect.never),
        ),
      );
      yield* pico(
        dir,
        Effect.gen(function* () {
          yield* create();
          yield* say(started);
          yield* Deferred.await(called);
          yield* Actions.call(LoopApi.actions.interrupt, { session: S1 });
          yield* Deferred.await(asked);
        }),
        {
          automation: around(late, "interrupt", () =>
            Effect.andThen(Deferred.succeed(asked, undefined), Effect.never),
          ),
        },
      );
      const seen = yield* pico(
        dir,
        Effect.gen(function* () {
          yield* noticed();
          yield* settled(dir);
          return yield* left(dir);
        }),
      );
      expect(seen).toMatchObject({ jobs: ["cancelled"], all: ["interrupted"], notices: 1 });
    }).pipe(Effect.scoped),
  );
});

describe("an execution whose session is archived while pico/automation-tools is off", () => {
  it.effect("is interrupted when the plugin is on again", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      yield* hold(dir);
      yield* pico(
        dir,
        Effect.gen(function* () {
          yield* create();
          yield* use("automation_start", start);
          yield* testing(dir, "pico");
        }),
      );
      const off = yield* pico(
        dir,
        Effect.gen(function* () {
          yield* Actions.call(LoopApi.actions.archive, { session: S1, archived: true });
          return yield* left(dir);
        }),
        { off: ["automation-tools"] },
      );
      const on = yield* pico(dir, Effect.andThen(settled(dir), left(dir)));
      expect(off).toMatchObject({ jobs: ["cancelled"], all: ["running"] });
      expect(on).toMatchObject({ jobs: ["cancelled"], all: ["interrupted"], notices: 1 });
    }).pipe(Effect.scoped),
  );
});

describe("pico/automation-tools/cancel", () => {
  it.effect("fails for an execution that is no job of it, and leaves that execution running", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      yield* hold(dir);
      const id = JobId.make("01KDVDNA006WS0A7AS7VS1T001");
      const seen = yield* pico(
        dir,
        Effect.gen(function* () {
          yield* Actions.call(AutomationApi.actions.start, { id, ...start });
          yield* testing(dir, "pico");
          const failure = yield* Effect.flip(
            Actions.call(AutomationToolsApi.actions.cancel, { job: id }),
          ).pipe(Effect.orDie);
          return { failure: failure.message, all: yield* executions };
        }),
      );
      expect(seen.failure).toContain(id);
      expect(seen.all).toMatchObject([{ status: "running" }]);
    }).pipe(Effect.scoped),
  );
});
