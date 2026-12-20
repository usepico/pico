import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Actions } from "@usepico/kernel-api";
import { WorkspacesApi } from "@usepico/workspaces/api";
import { asUi, create, list, tempDir } from "../test/workspaces.ts";

describe("patch", () => {
  it.effect(
    "replaces the fields it gets and keeps the rest: archived, projects as the whole new list, then the name, and answers WorkspaceNotFound for an id no workspace has, changing nothing",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const { id, seen } = yield* asUi(dir, () =>
          Effect.gen(function* () {
            const id = yield* create("demo", ["/a", "/b"]);
            const changes = [
              { id, archived: true },
              { id, projects: ["/c"] },
              { id, name: "renamed" },
              { id, projects: [] },
              { id: "01KDVDP000000000000000000Z", name: "x", projects: ["/x"], archived: false },
              { id: "ws-1", name: "x" },
            ];
            const seen = yield* Effect.forEach(changes, (change) =>
              Effect.zip(Actions.call(WorkspacesApi.actions.patch, change), list(true)),
            );
            return { id, seen };
          }),
        );
        const archived = (name: string, projects: ReadonlyArray<string>) => [
          { id, name, projects, archived: true },
        ];
        const patched = { _tag: "Patched" };
        const notFound = { _tag: "WorkspaceNotFound" };
        expect(seen).toStrictEqual([
          [patched, archived("demo", ["/a", "/b"])],
          [patched, archived("demo", ["/c"])],
          [patched, archived("renamed", ["/c"])],
          [patched, archived("renamed", [])],
          [notFound, archived("renamed", [])],
          [notFound, archived("renamed", [])],
        ]);
      }).pipe(Effect.scoped),
  );
});
