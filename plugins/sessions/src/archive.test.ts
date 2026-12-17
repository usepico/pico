import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Actions } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { type Entry, type SessionId, TranscriptApi } from "@usepico/transcript/api";
import {
  answer,
  archive,
  asUi,
  archivedRecorder,
  cancelJob,
  create,
  inputsFrom,
  jobsOf,
  kindsOf,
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
              archived: archived._tag,
              parent: yield* readAll(R1),
              childEntries: yield* readAll(child),
              jobs: yield* jobStates(R1),
            };
          }),
        );
        expect(seen.archived).toBe("Archived");
        expect(kindsOf(seen.childEntries).slice(-2)).toStrictEqual(["run-end", "archive"]);
        expect(seen.childEntries.at(-2)?.data).toStrictEqual({ _tag: "Interrupted" });
        expect(seen.childEntries.at(-1)?.data).toStrictEqual({ archived: true });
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
        expect(seen).toStrictEqual({ kept: { archived: true }, woken: { archived: false } });
      }).pipe(Effect.scoped),
  );
});

describe("a parent's message to its child", () => {
  it.effect(
    "unarchives an archived child in one write and starts a run that reads the prompt as given; the archived hook runs with false and the parent's job for it opens",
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
        expect(seen.said).toBe("Now say done");
        expect(recorder.archived).toStrictEqual([
          { session: seen.child, archived: true },
          { session: seen.child, archived: false },
        ]);
        expect(seen.jobs).toContainEqual({ title: seen.child, state: "running" });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "starts a run on a child whose job the parent cancelled, and the child reads the prompt as given",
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
        expect(seen).toStrictEqual({ sent: "Sent", said: "try X" });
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
    "archives a child whose parent was archived after it, and leaves a child the user unarchived after the parent",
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
            const left = yield* until(before.left, (entries) => entries.at(-1)?.kind === "archive");
            yield* settle;
            return { left: left.at(-1)?.data, kept: (yield* readAll(before.kept)).at(-1)?.data };
          }),
        );
        expect(seen).toStrictEqual({ left: { archived: true }, kept: { archived: false } });
      }).pipe(Effect.scoped),
  );
});
