import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { Actions } from "@usepico/kernel-api";
import type { SessionId } from "@usepico/transcript/api";
import { WorkspaceId, WorkspacesApi } from "@usepico/workspaces/api";
import { asUi, create, isDirectory, list, S1, S2, tempDir, writeFile } from "../test/workspaces.ts";

const open = (workspace: WorkspaceId, session: SessionId) =>
  Actions.call(WorkspacesApi.actions.open, { workspace, session });

const of = (session: SessionId) => Actions.call(WorkspacesApi.actions.of, { session });

const archive = (id: WorkspaceId, archived = true) =>
  Actions.call(WorkspacesApi.actions.patch, { id, archived });

const unknown = WorkspaceId.make("01KDVDP000000000000000000Z");

describe("open", () => {
  it.effect(
    "answers the cwd <data dir>/<workspace>/<session> and makes it, the same cwd again on a second call, and of answers the workspace",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const { w, answers, mine, none } = yield* asUi(dir, () =>
          Effect.gen(function* () {
            const w = yield* create("demo", ["/x"]);
            const answers = [yield* open(w, S1), yield* open(w, S1)];
            return { w, answers, mine: yield* of(S1), none: yield* of(S2) };
          }),
        );
        const cwd = `${dir}/workspaces/${w}/${S1}`;
        expect(answers).toStrictEqual([
          { _tag: "Opened", cwd },
          { _tag: "Opened", cwd },
        ]);
        expect(yield* isDirectory(cwd)).toBe(true);
        expect(mine).toStrictEqual({ id: w, name: "demo", projects: ["/x"], archived: false });
        expect(none).toBeNull();
      }).pipe(Effect.scoped),
  );

  it.effect(
    "answers SessionInOtherWorkspace with the session's workspace, and the session stays there",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const { w1, answer, mine } = yield* asUi(dir, () =>
          Effect.gen(function* () {
            const w1 = yield* create("one", []);
            const w2 = yield* create("two", []);
            yield* open(w1, S1);
            return { w1, answer: yield* open(w2, S1), mine: yield* of(S1) };
          }),
        );
        expect(answer).toStrictEqual({ _tag: "SessionInOtherWorkspace", workspace: w1 });
        expect(mine?.id).toBe(w1);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "answers WorkspaceArchived for a new session in an archived workspace and records nothing, but the same cwd for a session already in it",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const { w, before, refused, again, after, unarchived } = yield* asUi(dir, () =>
          Effect.gen(function* () {
            const w = yield* create("demo", []);
            const before = yield* open(w, S1);
            yield* archive(w);
            const refused = yield* open(w, S2);
            const again = yield* open(w, S1);
            const after = yield* of(S2);
            yield* archive(w, false);
            return { w, before, refused, again, after, unarchived: yield* open(w, S2) };
          }),
        );
        expect(before).toStrictEqual({ _tag: "Opened", cwd: `${dir}/workspaces/${w}/${S1}` });
        expect(refused).toStrictEqual({ _tag: "WorkspaceArchived" });
        expect(again).toStrictEqual(before);
        expect(after).toBeNull();
        expect(yield* isDirectory(`${dir}/workspaces/${w}/${S2}`)).toBe(true);
        expect(unarchived).toStrictEqual({ _tag: "Opened", cwd: `${dir}/workspaces/${w}/${S2}` });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "answers SessionInOtherWorkspace, not WorkspaceArchived, for a session in another workspace when this one is archived",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const { w1, answer } = yield* asUi(dir, () =>
          Effect.gen(function* () {
            const w1 = yield* create("one", []);
            const w2 = yield* create("two", []);
            yield* open(w1, S1);
            yield* archive(w2);
            return { w1, answer: yield* open(w2, S1) };
          }),
        );
        expect(answer).toStrictEqual({ _tag: "SessionInOtherWorkspace", workspace: w1 });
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
    "answers WorkspaceNotFound for an unknown workspace before it looks at the session's own",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const { fresh, known } = yield* asUi(dir, () =>
          Effect.gen(function* () {
            const w = yield* create("demo", []);
            yield* open(w, S1);
            return { fresh: yield* open(unknown, S2), known: yield* open(unknown, S1) };
          }),
        );
        expect(fresh).toStrictEqual({ _tag: "WorkspaceNotFound" });
        expect(known).toStrictEqual({ _tag: "WorkspaceNotFound" });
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
