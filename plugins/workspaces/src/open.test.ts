import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { Actions } from "@usepico/kernel-api";
import type { SessionId } from "@usepico/transcript/api";
import { WorkspaceId, WorkspacesApi } from "@usepico/workspaces/api";
import {
  asUi,
  create,
  isDirectory,
  list,
  S1,
  S2,
  S3,
  tempDir,
  writeFile,
} from "../test/workspaces.ts";

const open = (workspace: WorkspaceId, session: SessionId) =>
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
});
