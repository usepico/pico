import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { Actions, Hooks, KernelApi, Plugin } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { SessionsApi } from "@usepico/sessions/api";
import { type Entry, SessionId, TranscriptApi } from "@usepico/transcript/api";
import {
  asUi,
  cancelJob,
  create,
  failingSend,
  gatedLoop,
  answer,
  inputsFrom,
  readAll,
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

const archivedReport = (job: string, child: SessionId) =>
  `job ${job} cancelled: pico/sessions "${child}"\nSession ${child} was archived before your message reached it, so it did not get the message. Send the message again to unarchive the session and run it.`;

const deletingReport = (job: string, child: SessionId) =>
  `job ${job} cancelled: pico/sessions "${child}"\nSession ${child} was deleted or is being deleted, so it did not get your message.`;

const hasReport = (entries: ReadonlyArray<Entry>) => inputsFrom(entries, "pico/jobs").length > 0;

// Creates R1 and a busy child of it, holds the child's first model request, archives the child,
// waits for its report, and deletes it.
const deletedChild = (dir: string, models: Effect.Success<typeof scriptedModels>) =>
  Effect.gen(function* () {
    yield* create(R1, dir);
    const spawned = yield* spawnDirectly({ prompt: "Say ok", cwd: dir, session: R1 });
    if (spawned._tag !== "Spawned") return yield* Effect.die("no child");
    const job = yield* runningJob(R1, spawned.session);
    yield* models.next(spawned.session);
    yield* Actions.call(LoopApi.actions.archive, { session: spawned.session, archived: true });
    yield* until(R1, hasReport);
    yield* Actions.call(LoopApi.actions.delete, { session: spawned.session });
    return { child: spawned.session, job };
  });

describe("a child session that was deleted", () => {
  it.effect(
    "ends the job of a message that never reached it as cancelled with the archived report, after pico stopped while the message was on its way",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* create(R1, dir);
            yield* Effect.exit(spawnDirectly({ prompt: "Say ok", cwd: dir, session: R1 }));
            const [job] = (yield* jobsOf(R1)).jobs;
            if (job === undefined) return yield* Effect.die("no job");
            const child = SessionId.make(job.title);
            yield* Actions.call(LoopApi.actions.archive, { session: child, archived: true });
            const deleted = yield* Actions.call(LoopApi.actions.delete, { session: child });
            return {
              child,
              job: job.id,
              deleted,
              parent: yield* until(R1, hasReport),
              requests: models.seen.filter(({ cacheKey }) => cacheKey === child).length,
            };
          }),
          { loop: failingSend("pico/sessions") },
        );
        expect(seen.deleted).toStrictEqual({ _tag: "Deleted" });
        expect(seen.requests).toBe(0);
        expect(inputsFrom(seen.parent, "pico/jobs")).toStrictEqual([
          { key: seen.job, text: archivedReport(seen.job, seen.child) },
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect("forgets its parent, so a message to it is refused and its parent archives", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const models = yield* scriptedModels;
      const seen = yield* asUi(
        dir,
        models,
        Effect.gen(function* () {
          const { child } = yield* deletedChild(dir, models);
          const other = (yield* deletedChild(dir, models)).child;
          return {
            sent: (yield* sendDirectly({ child, prompt: "Now say done", session: R1 }))._tag,
            requests: (yield* readAll(child)).filter(({ kind }) => kind === "input").length,
            archived: (yield* Actions.call(LoopApi.actions.archive, {
              session: R1,
              archived: true,
            }))._tag,
            archives: (yield* readAll(other)).filter(({ kind }) => kind === "archive").length,
          };
        }),
      );
      expect(seen).toStrictEqual({
        sent: "NotYourChild",
        requests: 0,
        archived: "Archived",
        archives: 0,
      });
    }).pipe(Effect.scoped),
  );

  it.effect("answers no parent for a child that pico/loop/delete deleted", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const models = yield* scriptedModels;
      const seen = yield* asUi(
        dir,
        models,
        Effect.gen(function* () {
          const { child } = yield* deletedChild(dir, models);
          return yield* Actions.call(SessionsApi.actions.parent, { session: child });
        }),
      );
      expect(seen).toStrictEqual(null);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "archives no child of a parent whose child's session pico/transcript/delete removed",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const archived: Array<string> = [];
        const spy = Plugin.define(Plugin.api("acme/archive-spy", {}), {
          setup: () =>
            Hooks.on(
              KernelApi.hooks["action-call"],
              (value) =>
                Effect.sync(() => {
                  if (
                    value.call.action === LoopApi.actions.archive.name &&
                    value.call.by === "pico/sessions"
                  )
                    archived.push(value.call.id);
                  return value;
                }),
              { stage: "init" },
            ),
        });
        yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* create(R1, dir);
            const spawned = yield* spawnDirectly({ prompt: "Say ok", cwd: dir, session: R1 });
            if (spawned._tag !== "Spawned") return yield* Effect.die("no child");
            yield* Actions.call(TranscriptApi.actions.delete, { session: spawned.session });
            yield* Actions.call(LoopApi.actions.archive, { session: R1, archived: true });
          }),
          { more: [spy] },
        );
        expect(archived).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect("answers Deleted when it was deleted while the message was on its way", () =>
    Effect.gen(function* () {
      for (const busy of [true, false]) {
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
            yield* busy ? models.next(child) : answer(models, child, text("ok"));
            if (!busy) yield* until(R1, hasReport);
            const sending = yield* Effect.forkScoped(
              sendDirectly({ child, prompt: "Now say done", session: R1 }),
            );
            yield* Deferred.await(notify.reached);
            yield* Actions.call(LoopApi.actions.archive, { session: child, archived: true });
            const deleting = yield* Effect.forkScoped(
              Actions.call(LoopApi.actions.delete, { session: child }),
            );
            yield* Effect.repeat(
              Actions.call(LoopApi.actions.archive, { session: child, archived: true }),
              { until: (archived) => archived._tag === "NoSession" },
            );
            yield* Deferred.succeed(notify.release, undefined);
            return {
              child,
              job: spawnedJob,
              sent: yield* Fiber.join(sending),
              deleted: yield* Fiber.join(deleting),
              jobs: (yield* jobsOf(R1)).jobs.map(({ id, state }) => ({ id, state })),
              parent: yield* until(
                R1,
                (all) => inputsFrom(all, "pico/jobs").length === (busy ? 1 : 2),
              ),
            };
          }),
          {
            loop: gatedLoop("pico/sessions", {
              send: notify,
              when: (text) => text === "[from pico/sessions]\nNow say done",
            }),
          },
        );
        expect(seen.sent).toStrictEqual({
          _tag: "Deleted",
          child: seen.child,
          text: `Session ${seen.child} was deleted or is being deleted, so it cannot take messages. Start a new session with session_spawn if the work still needs one.`,
        });
        expect(seen.deleted).toStrictEqual({ _tag: "Deleted" });
        const job = busy ? seen.job : (seen.jobs.find(({ id }) => id !== seen.job)?.id ?? "");
        expect(seen.jobs.toSorted((a, b) => a.state.localeCompare(b.state))).toStrictEqual([
          { id: job, state: "cancelled" },
          ...(busy ? [] : [{ id: seen.job, state: "done" }]),
        ]);
        expect(inputsFrom(seen.parent, "pico/jobs").slice(busy ? 0 : 1)).toStrictEqual([
          { key: job, text: deletingReport(job, seen.child) },
        ]);
      }
    }).pipe(Effect.scoped),
  );

  it.effect(
    "answers Deleted and starts no job when it is deleted while the message waits for pico/sessions' other work on it",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const interrupt = yield* makeGate;
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* create(R1, dir);
            const spawned = yield* spawnDirectly({ prompt: "Say ok", cwd: dir, session: R1 });
            if (spawned._tag !== "Spawned") return yield* Effect.die("no child");
            const child = spawned.session;
            const job = yield* runningJob(R1, child);
            yield* models.next(child);
            const cancelling = yield* Effect.forkScoped(cancelJob(R1, job));
            yield* Deferred.await(interrupt.reached);
            yield* Actions.call(LoopApi.actions.archive, { session: child, archived: true });
            const deleting = yield* Effect.forkScoped(
              Actions.call(LoopApi.actions.delete, { session: child }),
            );
            yield* settle;
            const sending = yield* Effect.forkScoped(
              sendDirectly({ child, prompt: "Now say done", session: R1 }),
            );
            yield* settle;
            yield* Deferred.succeed(interrupt.release, undefined);
            yield* Fiber.join(cancelling);
            return {
              job,
              deleted: yield* Fiber.join(deleting),
              sent: (yield* Fiber.join(sending))._tag,
              jobs: (yield* jobsOf(R1)).jobs.map(({ id, state }) => ({ id, state })),
            };
          }),
          { loop: gatedLoop("pico/sessions", { interrupt }) },
        );
        expect(seen).toStrictEqual({
          job: seen.job,
          deleted: { _tag: "Deleted" },
          sent: "Deleted",
          jobs: [{ id: seen.job, state: "cancelled" }],
        });
      }).pipe(Effect.scoped),
  );

  it.effect("answers NotYourChild to a send after its last report, and starts no job", () =>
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
          yield* Actions.call(LoopApi.actions.archive, { session: child, archived: true });
          yield* Actions.call(LoopApi.actions.delete, { session: child });
          return {
            child,
            job: spawnedJob,
            sent: yield* sendDirectly({ child, prompt: "Now say done", session: R1 }),
            jobs: (yield* jobsOf(R1)).jobs.map(({ id, state }) => ({ id, state })),
          };
        }),
      );
      expect(seen.sent).toMatchObject({ _tag: "NotYourChild", child: seen.child });
      expect(seen.jobs).toStrictEqual([{ id: seen.job, state: "done" }]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "deleted while pico/sessions was off: when it is back, the child's job ends cancelled with the deleted report, and a send answers NotYourChild and starts no job",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const before = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* create(R1, dir);
            const spawned = yield* spawnDirectly({ prompt: "Say ok", cwd: dir, session: R1 });
            if (spawned._tag !== "Spawned") return yield* Effect.die("no child");
            yield* models.next(spawned.session);
            return { child: spawned.session, job: yield* runningJob(R1, spawned.session) };
          }),
        );
        yield* asUi(
          dir,
          yield* scriptedModels,
          Effect.gen(function* () {
            yield* Actions.call(LoopApi.actions.archive, { session: before.child, archived: true });
            yield* Actions.call(LoopApi.actions.delete, { session: before.child });
          }),
          { sessions: false },
        );
        const seen = yield* asUi(
          dir,
          yield* scriptedModels,
          Effect.gen(function* () {
            const parent = yield* until(R1, hasReport);
            return {
              reports: inputsFrom(parent, "pico/jobs"),
              sent: yield* sendDirectly({
                child: before.child,
                prompt: "Now say done",
                session: R1,
              }),
              jobs: (yield* jobsOf(R1)).jobs.map(({ id, state }) => ({ id, state })),
            };
          }),
        );
        expect(seen).toStrictEqual({
          reports: [{ key: before.job, text: deletedReport(before.job, before.child) }],
          sent: {
            _tag: "NotYourChild",
            child: before.child,
            text: `You cannot send to session ${before.child}: you did not start it, or it was deleted. Send only to the sessions session_spawn started for you that were not deleted.`,
          },
          jobs: [{ id: before.job, state: "cancelled" }],
        });
      }).pipe(Effect.scoped),
  );
});
