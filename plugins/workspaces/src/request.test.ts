import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Actions } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import type { SessionId } from "@usepico/transcript/api";
import { type WorkspaceId, WorkspacesApi } from "@usepico/workspaces/api";
import { asUi, create, fable, S1, S2, S3, tempDir } from "../test/workspaces.ts";

const open = (workspace: WorkspaceId, session: SessionId) =>
  Actions.call(WorkspacesApi.actions.open, { workspace, session });

const render = (session: SessionId) => Actions.call(LoopApi.actions.render, { session });

describe("the system part pico/workspaces adds to a request", () => {
  it.effect(
    "names the session's workspace with its id and projects at priority 150, or none, also once it is archived, is left out for a session in no workspace, and shows a patch in the next request",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const { w1, w2, systems } = yield* asUi(dir, ({ systems }) =>
          Effect.gen(function* () {
            const w1 = yield* create("pico", ["/x", "/y"]);
            const w2 = yield* create("empty", []);
            yield* open(w1, S1);
            yield* open(w2, S2);
            yield* Actions.call(WorkspacesApi.actions.patch, { id: w2, archived: true });
            for (const id of [S1, S2, S3]) {
              yield* Actions.call(LoopApi.actions.create, { id, cwd: "/w", model: fable });
              yield* render(id);
            }
            yield* Actions.call(WorkspacesApi.actions.patch, { id: w1, projects: ["/z"] });
            yield* render(S1);
            return { w1, w2, systems };
          }),
        );
        expect(systems).toStrictEqual([
          [{ priority: 150, text: `Workspace: pico (${w1})\nProjects: /x, /y` }],
          [{ priority: 150, text: `Workspace: empty (${w2})\nProjects: none` }],
          [],
          [{ priority: 150, text: `Workspace: pico (${w1})\nProjects: /z` }],
        ]);
      }).pipe(Effect.scoped),
  );
});
