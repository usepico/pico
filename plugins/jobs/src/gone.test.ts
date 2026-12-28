import { Database } from "bun:sqlite";
import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { ActionFailed, Actions, Hooks } from "@usepico/kernel-api";
import { JobsApi } from "@usepico/jobs/api";
import { LoopApi } from "@usepico/loop/api";
import { TranscriptApi } from "@usepico/transcript/api";
import {
  asUi,
  begin,
  create,
  createArchived,
  end,
  failureOf,
  holdingLookup,
  J1,
  J2,
  J3,
  remove,
  rowsOf,
  S1,
  S2,
  scriptedModels,
  settle,
  tempDir,
  watchedLoop,
} from "../test/jobs.ts";

const archive = (session: typeof S1, archived = true) =>
  Actions.call(LoopApi.actions.archive, { session, archived });

describe("the jobs of a deleted session", () => {
  it.effect(
    "go with their reports when the session is deleted, while another session keeps its own and an archived session keeps all",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const seen = yield* asUi(
          yield* scriptedModels,
          Effect.gen(function* () {
            yield* create(S1);
            yield* createArchived(S2);
            yield* begin({ id: J1, session: S1, title: "bun test" });
            yield* end({ id: J1, state: "done", report: "MARKER output of bun test" });
            yield* begin({ id: J2, session: S1, title: "bun lint" });
            yield* begin({ id: J3, session: S2, title: "bun build" });
            yield* end({ id: J3, state: "done", report: "built" });
            yield* archive(S1);
            const archived = yield* rowsOf(dir, S1);
            const listed = yield* Actions.call(JobsApi.actions.list, { session: S1 });
            const deleted = yield* remove(S1);
            return {
              archived: archived.map(({ id, report }) => [id, report]),
              listed: listed.jobs.map(({ id }) => id).toSorted(),
              deleted,
              s1: yield* rowsOf(dir, S1),
              s2: yield* rowsOf(dir, S2),
            };
          }),
          { dir },
        );
        expect(seen).toStrictEqual({
          archived: [
            [J1, "MARKER output of bun test"],
            [J2, "stopped on request"],
          ],
          listed: [J1, J2],
          deleted: { _tag: "Deleted" },
          s1: [],
          s2: [{ id: J3, report: "built" }],
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "a retry of a delete that another plugin's cleanup failed after the jobs were deleted succeeds",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        let failing = true;
        const seen = yield* asUi(
          yield* scriptedModels,
          Effect.gen(function* () {
            yield* create(S1);
            yield* begin({ id: J1, session: S1, title: "bun test" });
            yield* archive(S1);
            const failed = yield* failureOf(remove(S1));
            const rows = yield* rowsOf(dir, S1);
            failing = false;
            return { failed, rows, retried: yield* remove(S1) };
          }),
          {
            dir,
            handlers: Hooks.on(
              LoopApi.hooks.deleted,
              (deleted) =>
                failing
                  ? ActionFailed.failed("acme/cleanup could not clean up")
                  : Effect.succeed(deleted),
              { stage: "final" },
            ),
          },
        );
        expect(seen.failed).toContain("test/ui");
        expect(seen.rows).toStrictEqual([]);
        expect(seen.retried).toStrictEqual({ _tag: "Deleted" });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "fail the delete naming pico/jobs and keep the session when they cannot be deleted; a delete once they can answers Deleted and leaves no row",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const seen = yield* asUi(
          yield* scriptedModels,
          Effect.gen(function* () {
            yield* create(S1);
            yield* begin({ id: J1, session: S1, title: "bun test" });
            yield* end({ id: J1, state: "done", report: "ok" });
            yield* archive(S1);
            const db = new Database(`${dir}/jobs/jobs.db`);
            db.run(
              "CREATE TRIGGER no_delete BEFORE DELETE ON jobs BEGIN SELECT RAISE(ABORT, 'locked'); END",
            );
            const failed = yield* failureOf(remove(S1));
            const kept =
              (yield* Actions.call(TranscriptApi.actions.session, { session: S1 })) !== null;
            db.run("DROP TRIGGER no_delete");
            db.close();
            return {
              failed,
              kept,
              retried: yield* remove(S1),
              rows: yield* rowsOf(dir, S1),
            };
          }),
          { dir },
        );
        expect(seen.failed).toContain("pico/jobs");
        expect(seen.kept).toBe(true);
        expect(seen.retried).toStrictEqual({ _tag: "Deleted" });
        expect(seen.rows).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );
});

describe("a start for a session", () => {
  it.effect("records the job of a live session and of an archived one", () =>
    Effect.gen(function* () {
      const seen = yield* asUi(
        yield* scriptedModels,
        Effect.gen(function* () {
          yield* create(S1);
          yield* createArchived(S2);
          return [
            yield* begin({ id: J1, session: S1, title: "bun test" }),
            yield* begin({ id: J2, session: S2, title: "bun lint" }),
          ];
        }),
      );
      expect(seen).toStrictEqual([{ _tag: "Started" }, { _tag: "Started" }]);
    }).pipe(Effect.scoped),
  );

  it.effect("that never existed answers NoSession and records nothing", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const seen = yield* asUi(
        yield* scriptedModels,
        Effect.gen(function* () {
          return [yield* begin({ id: J1, session: S1, title: "bun test" }), yield* rowsOf(dir, S1)];
        }),
        { dir },
      );
      expect(seen).toStrictEqual([{ _tag: "NoSession" }, []]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "answers NoSession when it arrives while the delete runs its handlers, before or after the one of pico/jobs, and when it arrives after the delete, and leaves no row",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const answers: Array<string> = [];
        const startsIn = (stage: "init" | "filter", id: typeof J1) =>
          Hooks.on(
            LoopApi.hooks.deleted,
            (deleted) =>
              Effect.as(
                Effect.map(begin({ id, session: deleted.session, title: stage }), ({ _tag }) =>
                  answers.push(`${stage}: ${_tag}`),
                ),
                deleted,
              ),
            { stage },
          );
        const seen = yield* asUi(
          yield* scriptedModels,
          Effect.gen(function* () {
            yield* create(S1);
            yield* archive(S1);
            yield* remove(S1);
            answers.push(`after: ${(yield* begin({ id: J3, session: S1, title: "late" }))._tag}`);
            return yield* rowsOf(dir, S1);
          }),
          {
            dir,
            handlers: Effect.andThen(startsIn("init", J1), startsIn("filter", J2)),
          },
        );
        expect(answers).toStrictEqual(["init: NoSession", "filter: NoSession", "after: NoSession"]);
        expect(seen).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "answers NoSession when its session lookup was answered before the delete finished, and leaves no row",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const reached = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();
        const holding = holdingLookup(reached, release);
        const seen = yield* asUi(
          yield* scriptedModels,
          Effect.gen(function* () {
            yield* create(S1);
            yield* archive(S1);
            yield* holding.arm;
            const late = yield* Effect.forkChild(begin({ id: J1, session: S1, title: "late" }));
            yield* Deferred.await(reached);
            yield* remove(S1);
            yield* Deferred.succeed(release, undefined);
            return { answer: yield* Fiber.join(late), rows: yield* rowsOf(dir, S1) };
          }),
          { dir, transcript: holding.transcript },
        );
        expect(seen).toStrictEqual({ answer: { _tag: "NoSession" }, rows: [] });
      }).pipe(Effect.scoped),
  );
});

describe("a finish for a job that is gone", () => {
  it.effect("answers NotFound, writes no row and sends no notice", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const watched = watchedLoop();
      const seen = yield* asUi(
        yield* scriptedModels,
        Effect.gen(function* () {
          yield* create(S1);
          yield* begin({ id: J1, session: S1, title: "bun test" });
          yield* archive(S1);
          yield* remove(S1);
          yield* settle;
          const before = watched.notified.length;
          const finished = yield* end({ id: J1, state: "done", report: "late" });
          yield* settle;
          return {
            finished,
            rows: yield* rowsOf(dir, S1),
            notices: watched.notified.length - before,
          };
        }),
        { dir, loop: watched.definition },
      );
      expect(seen).toStrictEqual({ finished: { _tag: "NotFound" }, rows: [], notices: 0 });
    }).pipe(Effect.scoped),
  );
});

describe("a report of a deleted session", () => {
  it.effect("that was never delivered is not delivered after a restart", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const first = watchedLoop({ [J1]: "before" });
      yield* asUi(
        yield* scriptedModels,
        Effect.gen(function* () {
          yield* create(S1);
          yield* begin({ id: J1, session: S1, title: "bun test" });
          yield* end({ id: J1, state: "done", report: "ok" });
          yield* archive(S1);
          yield* remove(S1);
        }),
        { dir, loop: first.definition },
      );
      const second = watchedLoop();
      yield* asUi(
        yield* scriptedModels,
        Effect.gen(function* () {
          yield* settle;
        }),
        { dir, loop: second.definition },
      );
      expect([first.notified, second.notified]).toStrictEqual([[J1], []]);
    }).pipe(Effect.scoped),
  );
});
