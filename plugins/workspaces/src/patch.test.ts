import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Actions } from "@usepico/kernel-api";
import { WorkspaceId, WorkspacesApi } from "@usepico/workspaces/api";
import { asUi, called, create, list, S1, tempDir } from "../test/workspaces.ts";

const patch = (input: typeof WorkspacesApi.actions.patch.input.Type) =>
  Actions.call(WorkspacesApi.actions.patch, input);

const of = Actions.call(WorkspacesApi.actions.of, { session: S1 });

describe("patch", () => {
  it.effect(
    "replaces the fields it gets and keeps the rest: projects as the whole new list, then the name",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const {
          id,
          other: otherId,
          answers,
          seen,
        } = yield* asUi(dir, () =>
          Effect.gen(function* () {
            const id = yield* create("demo", ["/a", "/b"]);
            const other = yield* create("other", ["/o"]);
            yield* Actions.call(WorkspacesApi.actions.open, { workspace: id, session: S1 });
            const seen = [];
            const answers = [yield* patch({ id, projects: ["/c"] })];
            seen.push({ of: yield* of, list: yield* list() });
            answers.push(yield* patch({ id, name: "renamed" }));
            seen.push({ of: yield* of, list: yield* list() });
            answers.push(yield* patch({ id, projects: [] }));
            seen.push({ of: yield* of, list: yield* list() });
            return { id, other, answers, seen };
          }),
        );
        const other = { id: otherId, name: "other", projects: ["/o"], archived: false };
        expect(answers).toStrictEqual([
          { _tag: "Patched" },
          { _tag: "Patched" },
          { _tag: "Patched" },
        ]);
        expect(seen).toStrictEqual([
          {
            of: { id, name: "demo", projects: ["/c"], archived: false },
            list: [{ id, name: "demo", projects: ["/c"], archived: false }, other],
          },
          {
            of: { id, name: "renamed", projects: ["/c"], archived: false },
            list: [{ id, name: "renamed", projects: ["/c"], archived: false }, other],
          },
          {
            of: { id, name: "renamed", projects: [], archived: false },
            list: [{ id, name: "renamed", projects: [], archived: false }, other],
          },
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "trims the name and drops repeated projects as create does, and refuses a blank name or a relative path at input decode",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const { id, answers, listed } = yield* asUi(dir, () =>
          Effect.gen(function* () {
            const id = yield* create("demo", ["/a"]);
            const answers = [
              yield* called("pico/workspaces/patch", {
                id,
                name: " next ",
                projects: ["/b", "/c", "/b"],
              }),
              yield* called("pico/workspaces/patch", { id, name: "  " }),
              yield* called("pico/workspaces/patch", { id, projects: ["c"] }),
            ];
            return { id, answers, listed: yield* list() };
          }),
        );
        expect(answers).toMatchObject([
          { _tag: "Success", output: { _tag: "Patched" } },
          { _tag: "Failure", code: "invalid" },
          { _tag: "Failure", code: "invalid" },
        ]);
        expect(listed).toStrictEqual([
          { id, name: "next", projects: ["/b", "/c"], archived: false },
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect("keeps an archived workspace archived when another field changes", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const { id, archived } = yield* asUi(dir, () =>
        Effect.gen(function* () {
          const id = yield* create("demo", ["/a"]);
          yield* patch({ id, archived: true });
          yield* patch({ id, name: "late", projects: ["/b"] });
          return { id, archived: yield* list(true) };
        }),
      );
      expect(archived).toStrictEqual([{ id, name: "late", projects: ["/b"], archived: true }]);
    }).pipe(Effect.scoped),
  );

  it.effect("answers WorkspaceNotFound for an id no workspace has, and changes nothing", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const { id, answer, notUlid, listed } = yield* asUi(dir, () =>
        Effect.gen(function* () {
          const id = yield* create("demo", ["/a"]);
          const answer = yield* patch({
            id: WorkspaceId.make("01KDVDP000000000000000000Z"),
            name: "x",
            projects: [],
            archived: true,
          });
          const notUlid = yield* patch({ id: "ws-1", name: "x" });
          return { id, answer, notUlid, listed: yield* list() };
        }),
      );
      expect(answer).toStrictEqual({ _tag: "WorkspaceNotFound" });
      expect(notUlid).toStrictEqual({ _tag: "WorkspaceNotFound" });
      expect(listed).toStrictEqual([{ id, name: "demo", projects: ["/a"], archived: false }]);
    }).pipe(Effect.scoped),
  );
});
