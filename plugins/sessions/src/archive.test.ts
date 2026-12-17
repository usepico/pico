import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { Actions } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { type Entry, SessionId, TranscriptApi } from "@usepico/transcript/api";
import {
  answer,
  archive,
  asUi,
  archivedRecorder,
  calls,
  cancelJob,
  create,
  failingSend,
  gatedLoop,
  I2,
  inputsFrom,
  jobsOf,
  kindsOf,
  makeGate,
  R1,
  readAll,
  runningJob,
  type Options,
  type ScriptedModels,
  scriptedModels,
  sendDirectly,
  settle,
  spawnDirectly,
  started,
  stopAfterSend,
  tempDir,
  text,
  until,
  userText,
  W1,
  WorkApi,
} from "../test/sessions.ts";

const asUiWith = <A>(
  dir: string,
  models: ScriptedModels,
  script: () => Parameters<typeof asUi<A>>[2],
  more: Options["more"] = [],
) => asUi(dir, models, script(), { more });

const hasReport = (entries: ReadonlyArray<Entry>) => inputsFrom(entries, "pico/jobs").length > 0;

const spawned = (parent: SessionId, cwd: string, prompt = "Say ok") =>
  Effect.flatMap(spawnDirectly({ prompt, cwd, session: parent }), (answer) =>
    answer._tag === "Spawned" ? Effect.succeed(answer.session) : Effect.die("no child"),
  );

const jobStates = (session: SessionId) =>
  Effect.map(jobsOf(session), ({ jobs }) => jobs.map(({ title, state }) => ({ title, state })));

const afterLast = (entries: ReadonlyArray<Entry>, kind: string) =>
  kindsOf(entries.slice(entries.findLastIndex((entry) => entry.kind === kind) + 1));

describe("archiving a parent session", () => {
  it.effect(
    "archives its busy child, whose run ends Interrupted; the parent's job for it ends cancelled, and its report is recorded in the parent without a run",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const seen = yield* asUiWith(dir, models, () =>
          Effect.gen(function* () {
            yield* create(R1, dir);
            const child = yield* spawned(R1, dir);
            yield* models.next(child);
            const archived = yield* archive(R1);
            yield* until(R1, hasReport);
            yield* settle;
            return {
              child,
              archived,
              parent: yield* readAll(R1),
              childEntries: yield* readAll(child),
              jobs: yield* jobStates(R1),
            };
          }),
        );
        if (seen.archived._tag !== "Archived") return expect.fail("the parent was not archived");
        expect(kindsOf(seen.childEntries).slice(-2)).toStrictEqual(["run-end", "archive"]);
        expect(seen.childEntries.at(-2)?.data).toStrictEqual({ _tag: "Interrupted" });
        expect(seen.childEntries.at(-1)?.data).toStrictEqual({
          archived: true,
          since: seen.archived.seq,
        });
        expect(afterLast(seen.parent, "archive")).toStrictEqual(["input"]);
        expect(seen.jobs).toStrictEqual([{ title: seen.child, state: "cancelled" }]);
        expect(models.seen.filter(({ cacheKey }) => cacheKey === R1)).toHaveLength(0);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "changes no child when it is unarchived: an archived child stays archived, and a child the user unarchived stays unarchived",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const seen = yield* asUiWith(dir, models, () =>
          Effect.gen(function* () {
            yield* create(R1, dir);
            const kept = yield* spawned(R1, dir);
            yield* answer(models, kept, text("ok"));
            const woken = yield* spawned(R1, dir);
            yield* answer(models, woken, text("ok"));
            yield* until(R1, (entries) => inputsFrom(entries, "pico/jobs").length === 2);
            yield* archive(R1);
            yield* archive(woken, false);
            yield* archive(R1, false);
            yield* settle;
            return {
              kept: (yield* readAll(kept)).at(-1)?.data,
              woken: (yield* readAll(woken)).at(-1)?.data,
            };
          }),
        );
        expect(seen).toMatchObject({ kept: { archived: true }, woken: { archived: false } });
      }).pipe(Effect.scoped),
  );
});

describe("a parent's message to its child", () => {
  it.effect(
    "unarchives an archived child in one write and starts a run that reads the prompt after a [from pico/sessions] line; the archived hook runs with false and the parent's job for it opens",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const recorder = archivedRecorder();
        const seen = yield* asUiWith(
          dir,
          models,
          () =>
            Effect.gen(function* () {
              yield* create(R1, dir);
              const child = yield* spawned(R1, dir);
              yield* answer(models, child, text("ok"));
              yield* until(R1, hasReport);
              yield* archive(child);
              const sent = yield* sendDirectly({ child, prompt: "Now say done", session: R1 });
              const request = yield* models.next(child);
              return {
                child,
                sent: sent._tag,
                said: userText(request).at(-1),
                childEntries: yield* readAll(child),
                jobs: yield* jobStates(R1),
              };
            }),
          [recorder.definition],
        );
        expect(seen.sent).toBe("Sent");
        const [unarchived, input, start] = seen.childEntries.slice(-3);
        expect([unarchived?.kind, input?.kind, start?.kind]).toStrictEqual([
          "archive",
          "input",
          "run-start",
        ]);
        expect(unarchived?.data).toStrictEqual({ archived: false });
        expect([input?.seq, start?.seq]).toStrictEqual([
          (unarchived?.seq ?? 0) + 1,
          (unarchived?.seq ?? 0) + 2,
        ]);
        expect(seen.said).toBe("[from pico/sessions]\nNow say done");
        expect(recorder.archived).toStrictEqual([
          { session: seen.child, archived: true },
          { session: seen.child, archived: false },
        ]);
        expect(seen.jobs).toContainEqual({ title: seen.child, state: "running" });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "starts a run on a child whose job the parent cancelled, and the child reads the prompt after a [from pico/sessions] line",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const seen = yield* asUiWith(dir, models, () =>
          Effect.gen(function* () {
            yield* create(R1, dir);
            const child = yield* spawned(R1, dir);
            yield* models.next(child);
            yield* cancelJob(R1, yield* runningJob(R1, child));
            yield* until(R1, hasReport);
            const sent = yield* sendDirectly({ child, prompt: "try X", session: R1 });
            const request = yield* models.next(child);
            return { sent: sent._tag, said: userText(request).at(-1) };
          }),
        );
        expect(seen).toStrictEqual({ sent: "Sent", said: "[from pico/sessions]\ntry X" });
      }).pipe(Effect.scoped),
  );
});

describe("a message to a child from outside pico/sessions", () => {
  it.effect(
    "reaches the child's model as sent, with no [from line, while the parent's brief has its [from pico/sessions] line",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const seen = yield* asUiWith(dir, models, () =>
          Effect.gen(function* () {
            yield* create(R1, dir);
            const child = yield* spawned(R1, dir);
            yield* answer(models, child, text("ok"));
            yield* until(R1, hasReport);
            yield* Actions.call(LoopApi.actions.send, {
              session: child,
              id: I2,
              text: "Also check the logs",
            });
            return userText(yield* models.next(child));
          }),
        );
        expect(seen).toStrictEqual(["[from pico/sessions]\nSay ok", "Also check the logs"]);
      }).pipe(Effect.scoped),
  );
});

describe("a job report to a parent that is stopped", () => {
  it.effect("is recorded without a run when the parent's run was interrupted", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const models = yield* scriptedModels;
      const seen = yield* asUiWith(dir, models, () =>
        Effect.gen(function* () {
          yield* started(R1, dir);
          yield* models.next(R1);
          yield* Actions.call(WorkApi.actions.begin, { id: W1, session: R1 });
          yield* Actions.call(LoopApi.actions.interrupt, { session: R1 });
          yield* Actions.call(WorkApi.actions.end, { id: W1, report: "all green" });
          const parent = yield* until(R1, hasReport);
          yield* settle;
          return { after: afterLast(parent, "run-end"), requests: models.seen.length };
        }),
      );
      expect(seen).toStrictEqual({ after: ["input"], requests: 1 });
    }).pipe(Effect.scoped),
  );
});

describe("deleting an archived parent", () => {
  it.effect(
    "deletes its children and their children, archiving a child the user unarchived first",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const recorder = archivedRecorder();
        const seen = yield* asUiWith(
          dir,
          models,
          () =>
            Effect.gen(function* () {
              yield* create(R1, dir);
              const child = yield* spawned(R1, dir);
              yield* answer(models, child, text("ok"));
              const grandchild = yield* spawned(child, dir);
              yield* answer(models, grandchild, text("ok"));
              yield* until(child, hasReport);
              yield* until(R1, hasReport);
              yield* archive(R1);
              yield* archive(child, false);
              const deleted = yield* Actions.call(LoopApi.actions.delete, { session: R1 });
              const lookUp = (session: SessionId) =>
                Actions.call(TranscriptApi.actions.session, { session });
              return {
                child,
                deleted,
                sessions: [yield* lookUp(R1), yield* lookUp(child), yield* lookUp(grandchild)],
              };
            }),
          [recorder.definition],
        );
        expect(seen.deleted).toStrictEqual({ _tag: "Deleted" });
        expect(seen.sessions).toStrictEqual([null, null, null]);
        expect(
          recorder.archived.filter(({ session }) => session === seen.child).map((v) => v.archived),
        ).toStrictEqual([true, false, true]);
      }).pipe(Effect.scoped),
  );
});

describe("pico/sessions starting after an archive whose hook did not run", () => {
  it.effect(
    "archives a child whose parent was archived after the child's last archive change, and leaves a child the user unarchived after the parent",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const before = yield* asUiWith(dir, models, () =>
          Effect.gen(function* () {
            yield* create(R1, dir);
            const left = yield* spawned(R1, dir);
            yield* answer(models, left, text("ok"));
            const kept = yield* spawned(R1, dir);
            yield* answer(models, kept, text("ok"));
            yield* until(R1, (entries) => inputsFrom(entries, "pico/jobs").length === 2);
            yield* archive(left);
            yield* archive(left, false);
            yield* settle;
            yield* Actions.call(TranscriptApi.actions.write, {
              session: R1,
              entries: [{ kind: "archive", data: { archived: true } }],
            });
            yield* archive(kept);
            yield* archive(kept, false);
            return { left, kept };
          }),
        );
        const again = yield* scriptedModels;
        const seen = yield* asUiWith(dir, again, () =>
          Effect.gen(function* () {
            const left = yield* until(
              before.left,
              (entries) => entries.filter(({ kind }) => kind === "archive").length === 3,
            );
            yield* settle;
            return { left: left.at(-1)?.data, kept: (yield* readAll(before.kept)).at(-1)?.data };
          }),
        );
        expect(seen).toMatchObject({ left: { archived: true }, kept: { archived: false } });
      }).pipe(Effect.scoped),
  );
});

describe("a parent's archive reaching a child", () => {
  it.effect(
    "leaves a child the user unarchived after the parent's archive entry, though the cascade reached the child later",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const cascade = yield* makeGate;
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* create(R1, dir);
            const child = yield* spawned(R1, dir);
            yield* answer(models, child, text("ok"));
            yield* until(R1, hasReport);
            yield* archive(child);
            const archiving = yield* Effect.forkScoped(archive(R1));
            yield* Deferred.await(cascade.reached);
            yield* archive(child, false);
            yield* Deferred.succeed(cascade.release, undefined);
            yield* Fiber.join(archiving);
            return (yield* readAll(child)).at(-1)?.data;
          }),
          { loop: gatedLoop("pico/sessions", { archive: cascade }) },
        );
        expect(seen).toStrictEqual({ archived: false });
      }).pipe(Effect.scoped),
  );
});

describe("a message to a child that pico stopped before it was written", () => {
  it.effect(
    "is not sent when pico restarts after the child was archived; the parent's job for it ends cancelled with the archived report",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const before = yield* asUi(
          dir,
          yield* scriptedModels,
          Effect.gen(function* () {
            yield* create(R1, dir);
            yield* Effect.exit(spawnDirectly({ prompt: "Say ok", cwd: dir, session: R1 }));
            const [job] = (yield* jobsOf(R1)).jobs;
            if (job === undefined) return yield* Effect.die("no job");
            const child = SessionId.make(job.title);
            yield* archive(child);
            return { child, job: job.id };
          }),
          { loop: failingSend("pico/sessions") },
        );
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            const parent = yield* until(R1, hasReport);
            yield* settle;
            return {
              reports: inputsFrom(parent, "pico/jobs"),
              child: kindsOf(yield* readAll(before.child)),
              jobs: yield* jobStates(R1),
            };
          }),
        );
        expect(seen).toStrictEqual({
          reports: [
            {
              key: before.job,
              text: `job ${before.job} cancelled: pico/sessions "${before.child}"\nSession ${before.child} was archived before your message reached it, so it did not get the message. Send the message again to unarchive the session and run it.`,
            },
          ],
          child: ["model", "archive"],
          jobs: [{ title: before.child, state: "cancelled" }],
        });
        expect(models.seen.filter(({ cacheKey }) => cacheKey === before.child)).toHaveLength(0);
      }).pipe(Effect.scoped),
  );
});

describe("deleting a parent whose child a send unarchives before the child's delete", () => {
  it.effect("archives the child again and deletes it, and keeps no child alive", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const models = yield* scriptedModels;
      const childDelete = yield* makeGate;
      const seen = yield* asUi(
        dir,
        models,
        Effect.gen(function* () {
          yield* create(R1, dir);
          const child = yield* spawned(R1, dir);
          yield* answer(models, child, text("ok"));
          yield* until(R1, hasReport);
          yield* archive(R1);
          const deleting = yield* Effect.forkScoped(
            Actions.call(LoopApi.actions.delete, { session: R1 }),
          );
          yield* Deferred.await(childDelete.reached);
          const sent = yield* Actions.call(LoopApi.actions.send, {
            session: child,
            id: I2,
            text: "Now say done",
          });
          yield* Deferred.succeed(childDelete.release, undefined);
          const lookUp = (session: SessionId) =>
            Actions.call(TranscriptApi.actions.session, { session });
          return {
            sent: sent._tag,
            deleted: yield* Fiber.join(deleting),
            sessions: [yield* lookUp(R1), yield* lookUp(child)],
          };
        }),
        { loop: gatedLoop("pico/sessions", { delete: childDelete }) },
      );
      expect(seen).toStrictEqual({
        sent: "Sent",
        deleted: { _tag: "Deleted" },
        sessions: [null, null],
      });
    }).pipe(Effect.scoped),
  );
});

describe("archiving a parent while its run's session_spawn call is under way", () => {
  it.effect(
    "keeps the child the call made from running: the child is archived and the parent's job for it ends cancelled",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const firstPrompt = yield* makeGate;
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* started(R1, dir);
            yield* answer(models, R1, calls("session_spawn", { prompt: "Say ok", cwd: dir }));
            yield* Deferred.await(firstPrompt.reached);
            const archived = yield* archive(R1);
            yield* Deferred.succeed(firstPrompt.release, undefined);
            yield* settle;
            const [job] = (yield* jobsOf(R1)).jobs;
            const child = job === undefined ? undefined : SessionId.make(job.title);
            return {
              archived: archived._tag,
              child: child === undefined ? [] : kindsOf(yield* readAll(child)),
              requests: models.seen.filter(({ cacheKey }) => cacheKey === child).length,
              jobs: (yield* jobStates(R1)).map(({ state }) => state),
            };
          }),
          { loop: gatedLoop("pico/sessions", { send: firstPrompt }) },
        );
        expect(seen).toStrictEqual({
          archived: "Archived",
          child: ["model", "archive"],
          requests: 0,
          jobs: ["cancelled"],
        });
      }).pipe(Effect.scoped),
  );
});

describe("a spawn for a parent that is archived", () => {
  it.effect(
    "archives the child it makes instead of sending it the prompt, and ends the parent's job for it as cancelled",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* create(R1, dir);
            yield* archive(R1);
            const child = yield* spawned(R1, dir);
            const parent = yield* until(R1, hasReport);
            yield* settle;
            return {
              child: kindsOf(yield* readAll(child)),
              reports: inputsFrom(parent, "pico/jobs").map(({ text }) => text.split("\n")[1]),
              requests: models.seen.length,
            };
          }),
        );
        expect(seen.child).toStrictEqual(["model", "archive"]);
        expect(seen.reports).toHaveLength(1);
        expect(seen.reports[0]).toMatch(
          /^Your session was archived before your message reached session /,
        );
        expect(seen.requests).toBe(0);
      }).pipe(Effect.scoped),
  );
});

describe("a message to a child that pico wrote before it stopped", () => {
  it.effect(
    "counts as delivered when pico restarts after the child was archived: the parent gets the report of the child's interrupted run",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const first = yield* scriptedModels;
        const before = yield* asUi(
          dir,
          first,
          Effect.gen(function* () {
            yield* create(R1, dir);
            yield* Effect.exit(spawnDirectly({ prompt: "Say ok", cwd: dir, session: R1 }));
            const [job] = (yield* jobsOf(R1)).jobs;
            if (job === undefined) return yield* Effect.die("no job");
            const child = SessionId.make(job.title);
            yield* first.next(child);
            yield* archive(child);
            return { child, job: job.id };
          }),
          { loop: stopAfterSend("pico/sessions") },
        );
        const seen = yield* asUi(
          dir,
          yield* scriptedModels,
          Effect.map(until(R1, hasReport), (parent) => inputsFrom(parent, "pico/jobs")),
        );
        expect(seen).toStrictEqual([
          {
            key: before.job,
            text: `job ${before.job} cancelled: pico/sessions "${before.child}"\nSession ${before.child} finished 1 run since its last report.\nRun 1 was interrupted.`,
          },
        ]);
      }).pipe(Effect.scoped),
  );
});
