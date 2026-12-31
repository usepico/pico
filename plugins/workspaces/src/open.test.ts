import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Exit from "effect/Exit";
import { Actions, Hooks } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { type SessionId, TranscriptApi } from "@usepico/transcript/api";
import { WorkspaceId, WorkspacesApi } from "@usepico/workspaces/api";
import {
  asUi,
  create,
  fable,
  isDirectory,
  list,
  S1,
  S2,
  S3,
  tempDir,
  writeFile,
} from "../test/workspaces.ts";

const open = (workspace: WorkspaceId | null, session: SessionId) =>
  Actions.call(WorkspacesApi.actions.open, { workspace, session });

const of = (session: SessionId) => Actions.call(WorkspacesApi.actions.of, { session });

const archive = (id: WorkspaceId, archived = true) =>
  Actions.call(WorkspacesApi.actions.patch, { id, archived });

const unknown = WorkspaceId.make("01KDVDP000000000000000000Z");

describe("open", () => {
  it.effect(
    "answers Opened with the cwd <data dir>/<workspace>/<session>, which it makes, and keeps a session in the workspace it first opened in: SessionInOtherWorkspace elsewhere, WorkspaceArchived for a new session, and WorkspaceNotFound first",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const { w1, w2, first, answers, ofs, unarchived } = yield* asUi(dir, () =>
          Effect.gen(function* () {
            const w1 = yield* create("one", ["/x"]);
            const w2 = yield* create("two", []);
            const first = [yield* open(w1, S1), yield* open(w2, S2), yield* open(w1, S1)];
            yield* archive(w1);
            const answers = [
              yield* open(w1, S1),
              yield* open(w1, S3),
              yield* open(w1, S2),
              yield* open(w2, S1),
              yield* open(unknown, S1),
              yield* open(unknown, S3),
            ];
            const ofs = [yield* of(S1), yield* of(S2), yield* of(S3)];
            yield* archive(w1, false);
            return { w1, w2, first, answers, ofs, unarchived: yield* open(w1, S3) };
          }),
        );
        const opened = (w: WorkspaceId, session: SessionId) => ({
          _tag: "Opened",
          cwd: `${dir}/workspaces/${w}/${session}`,
        });
        expect(first).toStrictEqual([opened(w1, S1), opened(w2, S2), opened(w1, S1)]);
        expect(yield* isDirectory(opened(w1, S1).cwd)).toBe(true);
        expect(answers).toStrictEqual([
          opened(w1, S1),
          { _tag: "WorkspaceArchived" },
          { _tag: "SessionInOtherWorkspace", workspace: w2 },
          { _tag: "SessionInOtherWorkspace", workspace: w1 },
          { _tag: "WorkspaceNotFound" },
          { _tag: "WorkspaceNotFound" },
        ]);
        expect(ofs).toStrictEqual([
          { id: w1, name: "one", projects: ["/x"], archived: true },
          { id: w2, name: "two", projects: [], archived: false },
          null,
        ]);
        expect(unarchived).toStrictEqual(opened(w1, S3));
      }).pipe(Effect.scoped),
  );

  it.effect(
    "fails and leaves the session in no workspace when it cannot make the directory, so the session can open elsewhere",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const { failed, after, elsewhere, w2 } = yield* asUi(dir, () =>
          Effect.gen(function* () {
            const w1 = yield* create("one", []);
            const w2 = yield* create("two", []);
            yield* writeFile(`${dir}/workspaces/${w1}`);
            const failed = yield* Effect.exit(open(w1, S1));
            return { failed, after: yield* of(S1), elsewhere: yield* open(w2, S1), w2 };
          }),
        );
        expect(Exit.isFailure(failed)).toBe(true);
        expect(after).toBeNull();
        expect(elsewhere).toStrictEqual({ _tag: "Opened", cwd: `${dir}/workspaces/${w2}/${S1}` });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "puts a session that two calls open at once in one workspace; the other call answers SessionInOtherWorkspace with it",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const { answers, mine } = yield* asUi(dir, () =>
          Effect.gen(function* () {
            const w1 = yield* create("one", []);
            const w2 = yield* create("two", []);
            const answers = yield* Effect.all([open(w1, S1), open(w2, S1)], {
              concurrency: "unbounded",
            });
            return { answers, mine: yield* of(S1) };
          }),
        );
        const tags = answers.map(({ _tag }) => _tag).toSorted((a, b) => a.localeCompare(b));
        expect(tags).toStrictEqual(["Opened", "SessionInOtherWorkspace"]);
        const lost = answers.find(({ _tag }) => _tag === "SessionInOtherWorkspace");
        expect(lost).toStrictEqual({ _tag: "SessionInOtherWorkspace", workspace: mine?.id });
      }).pipe(Effect.scoped),
  );
});

describe("open with no workspace", () => {
  it.effect(
    "answers Opened with a directory of the session's own, the same on every call, and records no workspace",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const seen = yield* asUi(dir, () =>
          Effect.gen(function* () {
            const first = yield* open(null, S1);
            const again = yield* open(null, S1);
            const other = yield* open(null, S2);
            return {
              first,
              again,
              other,
              ofs: [yield* of(S1), yield* of(S2)],
              folders: [
                yield* isDirectory(`${dir}/workspaces/none/${S1}`),
                yield* isDirectory(`${dir}/workspaces/none/${S2}`),
              ],
            };
          }),
        );
        const opened = (session: SessionId) => ({
          _tag: "Opened",
          cwd: `${dir}/workspaces/none/${session}`,
        });
        expect(seen).toStrictEqual({
          first: opened(S1),
          again: opened(S1),
          other: opened(S2),
          ofs: [null, null],
          folders: [true, true],
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "answers SessionInOtherWorkspace with the workspace of a session that is in one, and makes no folder; opening the session of no workspace in a workspace still works",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const seen = yield* asUi(dir, () =>
          Effect.gen(function* () {
            const w1 = yield* create("one", []);
            yield* open(w1, S1);
            const refused = yield* open(null, S1);
            yield* open(null, S2);
            const joined = yield* open(w1, S2);
            return {
              w1,
              refused,
              joined,
              folder: yield* isDirectory(`${dir}/workspaces/none/${S1}`),
              mine: (yield* of(S2))?.id,
            };
          }),
        );
        expect(seen).toStrictEqual({
          w1: seen.w1,
          refused: { _tag: "SessionInOtherWorkspace", workspace: seen.w1 },
          joined: { _tag: "Opened", cwd: `${dir}/workspaces/${seen.w1}/${S2}` },
          folder: false,
          mine: seen.w1,
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "answers SessionDeleted for the id of a deleted session, making no folder, and for one whose delete has run the workspaces' hook and not yet pico/transcript's",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const entered = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();
        const pausing = Hooks.on(
          LoopApi.hooks.deleted,
          (deleted) =>
            Effect.as(
              Effect.andThen(Deferred.succeed(entered, undefined), Deferred.await(release)),
              deleted,
            ),
          { stage: "filter" },
        );
        const seen = yield* asUi(
          dir,
          () =>
            Effect.gen(function* () {
              yield* Actions.call(TranscriptApi.actions.create, { id: S1, cwd: "/tmp/w" });
              yield* Actions.call(TranscriptApi.actions.delete, { session: S1 });
              const deleted = yield* open(null, S1);
              yield* Actions.call(LoopApi.actions.create, {
                id: S2,
                cwd: "/tmp/w",
                model: fable,
              });
              yield* Actions.call(LoopApi.actions.archive, { session: S2, archived: true });
              const deleting = yield* Effect.forkChild(
                Actions.call(LoopApi.actions.delete, { session: S2 }),
              );
              yield* Deferred.await(entered);
              const during = yield* open(null, S2);
              yield* Deferred.succeed(release, undefined);
              yield* Fiber.join(deleting);
              return {
                deleted,
                during,
                folder: yield* isDirectory(`${dir}/workspaces/none/${S1}`),
                folderOfDeleting: yield* isDirectory(`${dir}/workspaces/none/${S2}`),
                of: yield* of(S2),
                other: yield* open(null, S3),
              };
            }),
          {},
          pausing,
        );
        expect(seen).toMatchObject({
          deleted: { _tag: "SessionDeleted" },
          during: { _tag: "SessionDeleted" },
          folder: false,
          folderOfDeleting: false,
          of: null,
          other: { _tag: "Opened" },
        });
      }).pipe(Effect.scoped),
  );
});

describe("after a restart", () => {
  it.effect("list and of answer as before", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const before = yield* asUi(dir, () =>
        Effect.gen(function* () {
          const w = yield* create("demo", ["/x", "/y"]);
          const gone = yield* create("gone", []);
          yield* archive(gone);
          yield* open(w, S1);
          return { listed: yield* list(), archived: yield* list(true), mine: yield* of(S1) };
        }),
      );
      const after = yield* asUi(dir, () =>
        Effect.gen(function* () {
          return { listed: yield* list(), archived: yield* list(true), mine: yield* of(S1) };
        }),
      );
      expect(before.listed).toHaveLength(1);
      expect(before.archived).toHaveLength(1);
      expect(after).toStrictEqual(before);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "answers SessionDeleted for the id of a deleted session, putting it in no workspace and making no folder",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const seen = yield* asUi(dir, () =>
          Effect.gen(function* () {
            const w1 = yield* create("one", []);
            yield* Actions.call(TranscriptApi.actions.create, { id: S1, cwd: "/tmp/w" });
            yield* Actions.call(TranscriptApi.actions.delete, { session: S1 });
            return {
              answer: yield* open(w1, S1),
              workspace: yield* of(S1),
              folder: yield* isDirectory(`${dir}/workspaces/${w1}/${S1}`),
              other: yield* open(w1, S2),
            };
          }),
        );
        expect(seen).toMatchObject({
          answer: { _tag: "SessionDeleted" },
          workspace: null,
          folder: false,
          other: { _tag: "Opened" },
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "takes the row of a deleted session away when it answers SessionDeleted, as one that pico/transcript deleted without the hook leaves",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const seen = yield* asUi(dir, () =>
          Effect.gen(function* () {
            const w1 = yield* create("one", []);
            yield* Actions.call(TranscriptApi.actions.create, { id: S1, cwd: "/tmp/w" });
            yield* open(w1, S1);
            const before = yield* of(S1);
            yield* Actions.call(TranscriptApi.actions.delete, { session: S1 });
            const answer = yield* open(w1, S1);
            return { before: before?.id === w1, answer, after: yield* of(S1) };
          }),
        );
        expect(seen).toStrictEqual({
          before: true,
          answer: { _tag: "SessionDeleted" },
          after: null,
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "answers SessionDeleted, and leaves no row, for a session whose delete has run the workspaces' hook and not yet pico/transcript's",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const entered = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();
        const pausing = Hooks.on(
          LoopApi.hooks.deleted,
          (deleted) =>
            Effect.as(
              Effect.andThen(Deferred.succeed(entered, undefined), Deferred.await(release)),
              deleted,
            ),
          { stage: "filter" },
        );
        const seen = yield* asUi(
          dir,
          () =>
            Effect.gen(function* () {
              const w1 = yield* create("one", []);
              yield* Actions.call(LoopApi.actions.create, {
                id: S1,
                cwd: "/tmp/w",
                model: fable,
              });
              yield* Actions.call(LoopApi.actions.archive, { session: S1, archived: true });
              const deleting = yield* Effect.forkChild(
                Actions.call(LoopApi.actions.delete, { session: S1 }),
              );
              yield* Deferred.await(entered);
              const during = yield* open(w1, S1);
              yield* Deferred.succeed(release, undefined);
              yield* Fiber.join(deleting);
              return {
                during,
                workspace: yield* of(S1),
                folder: yield* isDirectory(`${dir}/workspaces/${w1}/${S1}`),
              };
            }),
          {},
          pausing,
        );
        expect(seen).toMatchObject({
          during: { _tag: "SessionDeleted" },
          workspace: null,
          folder: false,
        });
      }).pipe(Effect.scoped),
  );
});
