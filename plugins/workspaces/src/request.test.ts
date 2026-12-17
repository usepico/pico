import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Actions } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { WorkspacesApi } from "@usepico/workspaces/api";
import { asUi, create, I2, runEnds, S1, S2, started, tempDir, text } from "../test/workspaces.ts";

describe("the system part pico/workspaces adds to a request", () => {
  it.effect(
    "names the session's workspace with its id and projects at priority 150, and the next request after a patch shows the new projects",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const { w, systems, seen } = yield* asUi(dir, ({ answer, seen }) =>
          Effect.gen(function* () {
            const w = yield* create("pico", ["/x", "/y"]);
            const opened = yield* Actions.call(WorkspacesApi.actions.open, {
              workspace: w,
              session: S1,
            });
            if (opened._tag !== "Opened") return yield* Effect.die(opened._tag);
            yield* started(S1, opened.cwd);
            const first = yield* answer(text("好"));
            yield* runEnds(S1, 1);
            yield* Actions.call(WorkspacesApi.actions.patch, { id: w, projects: ["/z"] });
            yield* Actions.call(LoopApi.actions.send, { session: S1, id: I2, text: "again" });
            const second = yield* answer(text("好"));
            return { w, systems: [first.system, second.system], seen };
          }),
        );
        expect(systems).toStrictEqual([
          [`Workspace: pico (${w})\nProjects: /x, /y`],
          [`Workspace: pico (${w})\nProjects: /z`],
        ]);
        expect(seen[0]).toStrictEqual([
          { priority: 150, text: `Workspace: pico (${w})\nProjects: /x, /y` },
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect("says none for a workspace with no projects", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const { w, system } = yield* asUi(dir, ({ answer }) =>
        Effect.gen(function* () {
          const w = yield* create("empty", []);
          yield* Actions.call(WorkspacesApi.actions.open, { workspace: w, session: S1 });
          yield* started(S1, "/tmp/w");
          return { w, system: (yield* answer(text("好"))).system };
        }),
      );
      expect(system).toStrictEqual([`Workspace: empty (${w})\nProjects: none`]);
    }).pipe(Effect.scoped),
  );

  it.effect("stays after the workspace is archived", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const { w, system } = yield* asUi(dir, ({ answer }) =>
        Effect.gen(function* () {
          const w = yield* create("old", ["/x"]);
          yield* Actions.call(WorkspacesApi.actions.open, { workspace: w, session: S1 });
          yield* Actions.call(WorkspacesApi.actions.patch, { id: w, archived: true });
          yield* started(S1, "/tmp/w");
          return { w, system: (yield* answer(text("好"))).system };
        }),
      );
      expect(system).toStrictEqual([`Workspace: old (${w})\nProjects: /x`]);
    }).pipe(Effect.scoped),
  );

  it.effect("is left out for a session that opened in no workspace, beside one that did", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const systems = yield* asUi(dir, ({ answer }) =>
        Effect.gen(function* () {
          const w = yield* create("pico", ["/x"]);
          yield* Actions.call(WorkspacesApi.actions.open, { workspace: w, session: S1 });
          yield* started(S2, "/tmp/w");
          const none = (yield* answer(text("好"))).system;
          yield* started(S1, "/tmp/w");
          const some = (yield* answer(text("好"))).system;
          return { none, some };
        }),
      );
      expect(systems.none ?? []).toStrictEqual([]);
      expect(systems.some).toHaveLength(1);
    }).pipe(Effect.scoped),
  );
});
