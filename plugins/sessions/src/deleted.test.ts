import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { Actions } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import type { Entry, SessionId } from "@usepico/transcript/api";
import {
  asUi,
  cancelJob,
  create,
  gatedLoop,
  answer,
  inputsFrom,
  jobsOf,
  makeGate,
  R1,
  runningJob,
  scriptedModels,
  sendDirectly,
  settle,
  spawnDirectly,
  tempDir,
  text,
  until,
} from "../test/sessions.ts";

const deletedReport = (job: string, child: SessionId) =>
  `job ${job} cancelled: pico/sessions "${child}"\nSession ${child} was deleted, and its runs since its last report were deleted with it.`;

// Creates R1 and a busy child of it, holds the child's first model request, and deletes the child.
const deletedChild = (dir: string, models: Effect.Success<typeof scriptedModels>) =>
  Effect.gen(function* () {
    yield* create(R1, dir);
    const spawned = yield* spawnDirectly({ prompt: "Say ok", cwd: dir, session: R1 });
    if (spawned._tag !== "Spawned") return yield* Effect.die("no child");
    const job = yield* runningJob(R1, spawned.session);
    yield* models.next(spawned.session);
    yield* Actions.call(LoopApi.actions.delete, { session: spawned.session });
    return { child: spawned.session, job };
  });

const hasReport = (entries: ReadonlyArray<Entry>) => inputsFrom(entries, "pico/jobs").length > 0;

describe("a child session that was deleted", () => {
  it.effect("ends its job as cancelled when the parent cancels the job", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const models = yield* scriptedModels;
      const seen = yield* asUi(
        dir,
        models,
        Effect.gen(function* () {
          const { child, job } = yield* deletedChild(dir, models);
          const cancelled = yield* cancelJob(R1, job);
          return {
            child,
            job,
            cancelled: cancelled.job.state,
            parent: yield* until(R1, hasReport),
          };
        }),
      );
      expect(seen.cancelled).toBe("cancelled");
      expect(inputsFrom(seen.parent, "pico/jobs")).toStrictEqual([
        { key: seen.job, text: deletedReport(seen.job, seen.child) },
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect("answers Deleted to a send, and its job ends cancelled", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const models = yield* scriptedModels;
      const seen = yield* asUi(
        dir,
        models,
        Effect.gen(function* () {
          const { child, job } = yield* deletedChild(dir, models);
          const sent = yield* sendDirectly({ child, prompt: "Now say done", session: R1 });
          return {
            child,
            job,
            sent,
            jobs: (yield* jobsOf(R1)).jobs.map(({ id, state }) => ({ id, state })),
            parent: yield* until(R1, hasReport),
          };
        }),
      );
      expect(seen.sent).toStrictEqual({
        _tag: "Deleted",
        child: seen.child,
        text: `Session ${seen.child} was deleted, so it cannot take messages. Start a new session with session_spawn if the work still needs one.`,
      });
      expect(seen.jobs).toStrictEqual([{ id: seen.job, state: "cancelled" }]);
      expect(inputsFrom(seen.parent, "pico/jobs")).toStrictEqual([
        { key: seen.job, text: deletedReport(seen.job, seen.child) },
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect("has its job ended as cancelled when pico next starts", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const models = yield* scriptedModels;
      const before = yield* asUi(dir, models, deletedChild(dir, models));
      const again = yield* scriptedModels;
      const parent = yield* asUi(dir, again, Effect.andThen(settle, until(R1, hasReport)));
      expect(inputsFrom(parent, "pico/jobs")).toStrictEqual([
        { key: before.job, text: deletedReport(before.job, before.child) },
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect("answers Deleted when it was deleted while the message was on its way", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const models = yield* scriptedModels;
      const notify = yield* makeGate;
      const seen = yield* asUi(
        dir,
        models,
        Effect.gen(function* () {
          yield* create(R1, dir);
          const spawned = yield* spawnDirectly({ prompt: "Say ok", cwd: dir, session: R1 });
          if (spawned._tag !== "Spawned") return yield* Effect.die("no child");
          const spawnedJob = yield* runningJob(R1, spawned.session);
          const child = spawned.session;
          yield* models.next(child);
          const sending = yield* Effect.forkScoped(
            sendDirectly({ child, prompt: "Now say done", session: R1 }),
          );
          yield* Deferred.await(notify.reached);
          yield* Actions.call(LoopApi.actions.delete, { session: child });
          yield* Deferred.succeed(notify.release, undefined);
          return {
            child,
            job: spawnedJob,
            sent: yield* Fiber.join(sending),
            jobs: (yield* jobsOf(R1)).jobs.map(({ id, state }) => ({ id, state })),
            parent: yield* until(R1, hasReport),
          };
        }),
        {
          loop: gatedLoop("pico/sessions", { notify, when: (text) => text === "Now say done" }),
        },
      );
      expect(seen.sent).toMatchObject({ _tag: "Deleted", child: seen.child });
      expect(seen.jobs).toStrictEqual([{ id: seen.job, state: "cancelled" }]);
      expect(inputsFrom(seen.parent, "pico/jobs")).toStrictEqual([
        { key: seen.job, text: deletedReport(seen.job, seen.child) },
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect("answers Deleted to a send after its last report, and starts no job", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const models = yield* scriptedModels;
      const seen = yield* asUi(
        dir,
        models,
        Effect.gen(function* () {
          yield* create(R1, dir);
          const spawned = yield* spawnDirectly({ prompt: "Say ok", cwd: dir, session: R1 });
          if (spawned._tag !== "Spawned") return yield* Effect.die("no child");
          const spawnedJob = yield* runningJob(R1, spawned.session);
          const child = spawned.session;
          yield* answer(models, child, text("ok"));
          yield* until(R1, hasReport);
          yield* Actions.call(LoopApi.actions.delete, { session: child });
          return {
            child,
            job: spawnedJob,
            sent: yield* sendDirectly({ child, prompt: "Now say done", session: R1 }),
            jobs: (yield* jobsOf(R1)).jobs.map(({ id, state }) => ({ id, state })),
          };
        }),
      );
      expect(seen.sent).toMatchObject({ _tag: "Deleted", child: seen.child });
      expect(seen.jobs).toStrictEqual([{ id: seen.job, state: "done" }]);
    }).pipe(Effect.scoped),
  );
});
