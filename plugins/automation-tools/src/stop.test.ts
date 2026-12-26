import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import { automation } from "@usepico/automation";
import { Actions } from "@usepico/kernel-api";
import { JobId, JobsApi } from "@usepico/jobs/api";
import { LoopApi } from "@usepico/loop/api";
import { AutomationApi } from "@usepico/automation/api";
import type { Script } from "@usepico/kernel/testing";
import { AutomationToolsApi } from "@usepico/automation-tools/api";
import {
  around,
  create,
  executions,
  hold,
  idIn,
  jobStates,
  noticed,
  notices,
  pico,
  ran,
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
    `job ${id} cancelled: pico/automation-tools "${check}"\nThe execution was interrupted.`,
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

describe("a call of automation_start that is stopped before it answers", () => {
  it.effect(
    "leaves its execution interrupted and its job cancelled, whether the execution was started by then or not",
    () =>
      Effect.gen(function* () {
        const cut = (when: "before" | "after") =>
          Effect.gen(function* () {
            const dir = yield* tempDir;
            yield* hold(dir);
            const called = yield* Deferred.make<void>();
            const open = yield* Deferred.make<void>();
            const asked = yield* Deferred.make<void>();
            const gate = Effect.andThen(Deferred.succeed(called, undefined), Deferred.await(open));
            const late = around(automation, "start", (run) =>
              when === "before" ? Effect.andThen(gate, run) : Effect.tap(run, () => gate),
            );
            const watched = around(late, "interrupt", (run) =>
              Effect.tap(run, () => Deferred.succeed(asked, undefined)),
            );
            return yield* pico(
              dir,
              Effect.gen(function* () {
                yield* create();
                yield* say(`automation_start {"automation":"${check}","payload":{"repo":"pico"}}`);
                yield* Deferred.await(called);
                yield* Actions.call(LoopApi.actions.interrupt, { session: S1 });
                yield* Deferred.await(asked);
                yield* Deferred.succeed(open, undefined);
                yield* noticed();
                yield* settled(dir);
                return {
                  jobs: (yield* jobStates()).map(({ state }) => state),
                  all: (yield* executions).map(({ status }) => status),
                };
              }),
              { automation: watched },
            );
          }).pipe(Effect.scoped);
        const left = { jobs: ["cancelled"], all: ["interrupted"] };
        expect(yield* cut("before")).toEqual(left);
        expect(yield* cut("after")).toEqual(left);
      }),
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
