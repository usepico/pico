import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Actions } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { WorkspacesApi } from "@usepico/workspaces/api";
import { asUi, create, fable, isDirectory, S1, S2, tempDir } from "../test/workspaces.ts";

describe("a deleted session", () => {
  it.effect(
    "leaves its workspace, so of answers null, and its cwd stays on disk; other sessions stay",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const seen = yield* asUi(dir, () =>
          Effect.gen(function* () {
            const w = yield* create("demo", []);
            const opened = yield* Actions.call(WorkspacesApi.actions.open, {
              workspace: w,
              session: S1,
            });
            yield* Actions.call(WorkspacesApi.actions.open, { workspace: w, session: S2 });
            const cwd = opened._tag === "Opened" ? opened.cwd : "";
            yield* Actions.call(LoopApi.actions.create, { id: S1, cwd, model: fable });
            yield* Actions.call(LoopApi.actions.archive, { session: S1, archived: true });
            const deleted = yield* Actions.call(LoopApi.actions.delete, { session: S1 });
            return {
              cwd,
              deleted: deleted._tag,
              s1: yield* Actions.call(WorkspacesApi.actions.of, { session: S1 }),
              s2: (yield* Actions.call(WorkspacesApi.actions.of, { session: S2 }))?.id,
              w,
            };
          }),
        );
        expect(seen).toMatchObject({ deleted: "Deleted", s1: null, s2: seen.w });
        expect(yield* isDirectory(seen.cwd)).toBe(true);
      }).pipe(Effect.scoped),
  );
});
