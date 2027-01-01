import { Database } from "bun:sqlite";
import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { automation } from "@usepico/automation";
import { ActionFailed, Actions } from "@usepico/kernel-api";
import { jobs } from "@usepico/jobs";
import { LoopApi } from "@usepico/loop/api";
import { SessionId, TranscriptApi } from "@usepico/transcript/api";
import { AutomationToolsApi } from "@usepico/automation-tools/api";
import {
  around,
  create,
  executionOver,
  executions,
  hold,
  jobStates,
  pico,
  ran,
  S1,
  settled,
  tempDir,
  testing,
  type Options,
} from "../test/pico.ts";

const S2 = SessionId.make("01KDVDNA006WS0A7AS7VS2T4TR");
const start = { automation: "acme/ci/check", payload: { repo: "pico" } };

const startsOf = (dir: string, session: SessionId) => {
  const database = new Database(`${dir}/automation-tools/automation-tools.db`, { readonly: true });
  try {
    return database.query("SELECT id FROM starts WHERE session = ?").all(session);
  } finally {
    database.close();
  }
};

const archive = (session = S1) =>
  Actions.call(LoopApi.actions.archive, { session, archived: true });
const remove = (session = S1) => Actions.call(LoopApi.actions.delete, { session });
const startFor = (session = S1, payload = start.payload) =>
  Actions.call(AutomationToolsApi.actions.start, { ...start, payload, session });

describe("deleting a session that has executions", { timeout: 20_000 }, () => {
  it.effect("interrupts its execution and keeps no start of it", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      yield* hold(dir);
      const seen = yield* pico(
        dir,
        Effect.gen(function* () {
          yield* create();
          yield* archive();
          yield* startFor();
          yield* testing(dir, "pico");
          const answer = yield* remove();
          yield* executionOver(dir);
          return { answer, all: yield* executions, starts: startsOf(dir, S1) };
        }),
      );
      expect(seen.answer).toStrictEqual({ _tag: "Deleted" });
      expect(seen.all).toMatchObject([{ status: "interrupted" }]);
      expect(seen.starts).toStrictEqual([]);
    }).pipe(Effect.scoped),
  );

  it.effect("interrupts each of its executions and leaves another session's running", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      yield* hold(dir);
      const seen = yield* pico(
        dir,
        Effect.gen(function* () {
          yield* create();
          yield* create(S2);
          yield* archive();
          yield* startFor(S1, { repo: "pico" });
          yield* startFor(S1, { repo: "web" });
          yield* startFor(S2, { repo: "other" });
          yield* Effect.forEach(["pico", "web", "other"], (repo) => testing(dir, repo));
          const answer = yield* remove();
          yield* Effect.sleep("2 seconds");
          return {
            answer,
            all: (yield* executions).map(({ status }) => status).toSorted(),
            s1: startsOf(dir, S1),
            s2: startsOf(dir, S2).length,
            jobs: (yield* jobStates(S2)).map(({ state }) => state),
          };
        }),
      );
      expect(seen).toStrictEqual({
        answer: { _tag: "Deleted" },
        all: ["interrupted", "interrupted", "running"],
        s1: [],
        s2: 1,
        jobs: ["running"],
      });
    }).pipe(Effect.scoped),
  );

  it.effect("deletes a session with no execution", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const answer = yield* pico(
        dir,
        Effect.gen(function* () {
          yield* create();
          yield* archive();
          return yield* remove();
        }),
      );
      expect(answer).toStrictEqual({ _tag: "Deleted" });
    }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps the session and fails naming the plugin while interrupting fails, and deletes it once it works",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        yield* hold(dir);
        let broken = true;
        const failing = around(automation, "interrupt", (run) =>
          Effect.suspend(() =>
            broken ? Effect.fail(ActionFailed.failed("the database is busy")) : run,
          ),
        );
        const seen = yield* pico(
          dir,
          Effect.gen(function* () {
            yield* create();
            yield* archive();
            yield* startFor();
            yield* testing(dir, "pico");
            const first = yield* Effect.match(remove(), {
              onFailure: ({ message }) => message,
              onSuccess: () => "deleted",
            });
            const kept = yield* Actions.call(TranscriptApi.actions.session, { session: S1 });
            broken = false;
            const second = yield* remove();
            yield* executionOver(dir);
            return { first, kept, second, all: yield* executions };
          }),
          { automation: failing },
        );
        expect(seen.first).toContain("pico/automation-tools");
        expect(seen.first).toContain(`kept session ${S1}`);
        expect(seen.kept).toMatchObject({ id: S1 });
        expect(seen.second).toStrictEqual({ _tag: "Deleted" });
        expect(seen.all).toMatchObject([{ status: "interrupted" }]);
      }).pipe(Effect.scoped),
  );

  it.effect("waits for an interrupt that takes longer than the default hook timeout", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      yield* hold(dir);
      const slow = around(automation, "interrupt", (run) =>
        Effect.andThen(Effect.sleep("11 seconds"), run),
      );
      const seen = yield* pico(
        dir,
        Effect.gen(function* () {
          yield* create();
          yield* archive();
          yield* startFor();
          yield* testing(dir, "pico");
          const answer = yield* remove();
          yield* executionOver(dir);
          return { answer, all: yield* executions };
        }),
        { automation: slow },
      );
      expect(seen.answer).toStrictEqual({ _tag: "Deleted" });
      expect(seen.all).toMatchObject([{ status: "interrupted" }]);
    }).pipe(Effect.scoped),
  );

  it.effect("starts nothing again for it after pico restarts", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      yield* hold(dir);
      yield* pico(
        dir,
        Effect.gen(function* () {
          yield* create();
          yield* archive();
          yield* startFor();
          yield* testing(dir, "pico");
          yield* remove();
          yield* executionOver(dir);
        }),
      );
      const after = yield* pico(
        dir,
        Effect.gen(function* () {
          yield* Effect.sleep("2 seconds");
          return { all: yield* executions, starts: startsOf(dir, S1) };
        }),
      );
      expect(after.all).toMatchObject([{ status: "interrupted" }]);
      expect(after.starts).toStrictEqual([]);
      expect(yield* ran(dir)).toStrictEqual(["locked pico", "testing pico", "unlocked pico"]);
    }).pipe(Effect.scoped),
  );
});

describe("a start that is on its way while its session is deleted", { timeout: 20_000 }, () => {
  const racing = (where: "before" | "failing" | "after" | "jobs") =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      yield* hold(dir);
      const called = yield* Deferred.make<void>();
      const go = yield* Deferred.make<void>();
      let failed = false;
      const stall = Effect.andThen(Deferred.succeed(called, undefined), Deferred.await(go));
      const options: Options =
        where === "before"
          ? { automation: around(automation, "start", (run) => Effect.andThen(stall, run)) }
          : where === "failing"
            ? {
                automation: around(automation, "start", (run) =>
                  Effect.suspend(() => {
                    if (failed) return run;
                    failed = true;
                    return Effect.andThen(stall, Effect.fail(ActionFailed.failed("busy")));
                  }),
                ),
              }
            : where === "after"
              ? { automation: around(automation, "start", (run) => Effect.tap(run, () => stall)) }
              : { jobs: around(jobs, "start", (run) => Effect.andThen(stall, run)) };
      return yield* pico(
        dir,
        Effect.gen(function* () {
          yield* create();
          yield* archive();
          const starting = yield* Effect.forkScoped(
            Effect.match(startFor(), {
              onFailure: ({ message }) => message,
              onSuccess: () => "started",
            }),
          );
          yield* Deferred.await(called);
          const answer = yield* remove();
          yield* Deferred.succeed(go, undefined);
          const refusal = yield* Fiber.join(starting);
          yield* executionOver(dir);
          yield* settled(dir);
          return {
            answer,
            refusal,
            running: (yield* executions).filter(({ status }) => status === "running"),
            starts: startsOf(dir, S1),
          };
        }),
        options,
      );
    }).pipe(Effect.scoped);

  const moments = {
    before: "before pico/automation/start makes the execution",
    failing: "while pico/automation/start fails and is asked again",
    after: "after pico/automation/start made the execution",
    jobs: "before pico/jobs/start records the job",
  } as const;

  for (const [where, moment] of Object.entries(moments) as Array<[keyof typeof moments, string]>)
    it.effect(`leaves no running execution and no start when the delete comes ${moment}`, () =>
      Effect.gen(function* () {
        const seen = yield* racing(where);
        expect(seen).toStrictEqual({
          answer: { _tag: "Deleted" },
          refusal: `session ${S1} does not exist or is being deleted, so the execution has no session to report to; it was interrupted unless it had already ended`,
          running: [],
          starts: [],
        });
      }),
    );
});

describe("a start whose job pico/jobs has recorded but not answered", { timeout: 20_000 }, () => {
  it.effect("leaves no running execution and no start when the delete comes then", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      yield* hold(dir);
      const called = yield* Deferred.make<void>();
      const go = yield* Deferred.make<void>();
      const stall = Effect.andThen(Deferred.succeed(called, undefined), Deferred.await(go));
      const seen = yield* pico(
        dir,
        Effect.gen(function* () {
          yield* create();
          yield* archive();
          const starting = yield* Effect.forkScoped(Effect.exit(startFor()));
          yield* Deferred.await(called);
          const answer = yield* remove();
          yield* Deferred.succeed(go, undefined);
          yield* Fiber.join(starting);
          yield* executionOver(dir);
          yield* settled(dir);
          return {
            answer,
            running: (yield* executions).filter(({ status }) => status === "running"),
            starts: startsOf(dir, S1),
          };
        }),
        { jobs: around(jobs, "start", (run) => Effect.tap(run, () => stall)) },
      );
      expect(seen).toStrictEqual({ answer: { _tag: "Deleted" }, running: [], starts: [] });
    }).pipe(Effect.scoped),
  );
});

describe(
  "an execution whose start was cut by a restart after its session was deleted",
  { timeout: 20_000 },
  () => {
    it.effect(
      "is interrupted when pico is on again, if its execution began after the delete asked",
      () =>
        Effect.gen(function* () {
          const dir = yield* tempDir;
          yield* hold(dir);
          const called = yield* Deferred.make<void>();
          const go = yield* Deferred.make<void>();
          const late = around(automation, "start", (run) =>
            Effect.andThen(
              Effect.andThen(Deferred.succeed(called, undefined), Deferred.await(go)),
              Effect.andThen(run, Effect.never),
            ),
          );
          yield* pico(
            dir,
            Effect.gen(function* () {
              yield* create();
              yield* archive();
              yield* Effect.forkDetach(startFor());
              yield* Deferred.await(called);
              yield* remove();
              yield* Deferred.succeed(go, undefined);
              yield* testing(dir, "pico");
            }),
            { automation: late },
          );
          const after = yield* pico(
            dir,
            Effect.gen(function* () {
              yield* executionOver(dir);
              yield* settled(dir);
              return yield* executions;
            }),
          );
          expect(after).toMatchObject([{ status: "interrupted" }]);
        }).pipe(Effect.scoped),
    );

    it.effect("does not begin when pico is on again, if its execution had not begun", () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        yield* hold(dir);
        const called = yield* Deferred.make<void>();
        const stuck = around(automation, "start", () =>
          Effect.andThen(Deferred.succeed(called, undefined), Effect.never),
        );
        yield* pico(
          dir,
          Effect.gen(function* () {
            yield* create();
            yield* archive();
            yield* Effect.forkDetach(startFor());
            yield* Deferred.await(called);
            yield* remove();
          }),
          { automation: stuck },
        );
        const after = yield* pico(
          dir,
          Effect.gen(function* () {
            yield* settled(dir);
            yield* Effect.sleep("2 seconds");
            return yield* executions;
          }),
        );
        expect(after).toStrictEqual([]);
        expect(yield* ran(dir)).toStrictEqual([]);
      }).pipe(Effect.scoped),
    );
  },
);
