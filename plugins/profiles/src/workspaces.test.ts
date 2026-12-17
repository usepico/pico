import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { files } from "@usepico/files";
import { workspaces } from "@usepico/workspaces";
import { said, systemIn, toolNamesIn } from "../test/fake-anthropic.ts";
import { assign, dataDir, S1, S2, turn, withKernel } from "../test/profiles.ts";

const deferredWorkspaces = [
  "Deferred tools (tool_search finds, tool_run calls):",
  "- workspaces (workspace_create, workspace_list, workspace_patch): Create, list and change workspaces: named groups of sessions, each with the project folders its sessions work on.",
].join("\n");

describe("the pico/workspaces tools a session with a profile sees", () => {
  it.effect(
    "are left out with tool_search, tool_run and the deferred list for a profile that denies pico/workspaces, and stay deferred for a session with no profile",
    () =>
      Effect.gen(function* () {
        const { bodies } = yield* withKernel(
          yield* dataDir,
          [[said("好")], [said("好")]],
          { profiles: { solo: { deny: ["pico/workspaces/*"] } } },
          [files, { definition: workspaces, settings: { tools: true } }],
          Effect.gen(function* () {
            yield* assign(S1, "solo");
            yield* turn(S1, 1);
            yield* turn(S2, 1);
          }),
        );
        expect(toolNamesIn(bodies[0])).toStrictEqual(["edit", "read", "write"]);
        expect(systemIn(bodies[0])).toStrictEqual([]);
        expect(toolNamesIn(bodies[1])).toStrictEqual([
          "edit",
          "read",
          "write",
          "tool_search",
          "tool_run",
        ]);
        expect(systemIn(bodies[1])).toStrictEqual([deferredWorkspaces]);
      }).pipe(Effect.scoped),
  );
});
