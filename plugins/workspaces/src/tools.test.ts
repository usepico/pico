import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Actions } from "@usepico/kernel-api";
import { ToolsApi } from "@usepico/tools/api";
import { WorkspacesApi } from "./api.ts";
import { asUi, S1, type Settings, tempDir } from "../test/workspaces.ts";

const offeredWith = (settings: Settings) =>
  Effect.gen(function* () {
    const dir = yield* tempDir;
    return yield* asUi(
      dir,
      ({ offered }) =>
        Effect.as(
          Actions.call(ToolsApi.actions.search, { session: S1, cwd: "/w", query: "workspace" }),
          offered,
        ),
      settings,
    );
  });

const tool = (action: string) => ({
  tool: `workspace_${action}`,
  action: `pico/workspaces/${action}`,
  ...(action === "list" ? { resume: "pico/workspaces/list" } : {}),
  mode: "deferred",
  description: WorkspacesApi.actions[action as "create" | "list" | "patch"].description,
});

describe("the workspaces tools", () => {
  it.effect(
    "are one workspaces group of deferred tools for create, list and patch with tools = true, and none by default or with tools = false",
    () =>
      Effect.gen(function* () {
        const offered = yield* Effect.forEach([{ tools: true }, {}, { tools: false }], offeredWith);
        expect(offered.map((runs) => runs.map(({ groups }) => groups))).toStrictEqual([
          [
            [
              {
                group: "workspaces",
                description:
                  "Create, list and change workspaces: named groups of sessions, each with the project folders its sessions work on.",
                tools: [tool("create"), tool("list"), tool("patch")],
              },
            ],
          ],
          [[]],
          [[]],
        ]);
      }).pipe(Effect.scoped),
  );
});
