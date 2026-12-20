import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Actions } from "@usepico/kernel-api";
import { ToolsApi } from "@usepico/tools/api";
import { asUi, S1, type Settings, tempDir } from "../test/workspaces.ts";

const exposedWith = (settings: Settings) =>
  Effect.gen(function* () {
    const dir = yield* tempDir;
    return yield* asUi(
      dir,
      ({ exposed }) =>
        Effect.as(
          Actions.call(ToolsApi.actions.search, { session: S1, cwd: "/w", query: "workspace" }),
          exposed,
        ),
      settings,
    );
  });

const tool = (action: string) => ({
  tool: `workspace_${action}`,
  action: `pico/workspaces/${action}`,
  mode: "deferred",
});

describe("the workspaces tools", () => {
  it.effect(
    "are one workspaces group of deferred tools for create, list and patch with tools = true, and none by default or with tools = false",
    () =>
      Effect.gen(function* () {
        const exposed = yield* Effect.forEach([{ tools: true }, {}, { tools: false }], exposedWith);
        const none = [{ session: S1, cwd: "/w", groups: [] }];
        expect(exposed).toStrictEqual([
          [
            {
              session: S1,
              cwd: "/w",
              groups: [
                {
                  group: "workspaces",
                  description:
                    "Create, list and change workspaces: named groups of sessions, each with the project folders its sessions work on.",
                  tools: [tool("create"), tool("list"), tool("patch")],
                },
              ],
            },
          ],
          none,
          none,
        ]);
      }).pipe(Effect.scoped),
  );
});
