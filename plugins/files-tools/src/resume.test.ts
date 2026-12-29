import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Actions, Hooks, Plugin } from "@usepico/kernel-api";
import { type ToolGroup, ToolsApi } from "@usepico/tools/api";
import { S1, tempDir, withFiles } from "../test/files-tools.ts";

// acme/spy keeps the tool groups pico/tools collected, as its last filter handler saw them.
const spying = (seen: Array<ToolGroup>) =>
  Plugin.define(Plugin.api("acme/spy", {}), {
    requires: [ToolsApi],
    setup: () =>
      Hooks.on(
        ToolsApi.hooks["session-tools"],
        (value) => Effect.sync(() => (seen.push(...value.groups), value)),
        { stage: "filter" },
      ),
  });

describe("the files tools", () => {
  it.effect("let a resumed run read again, and never edit or write again", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const seen: Array<ToolGroup> = [];
      yield* withFiles(
        dir,
        Actions.call(ToolsApi.actions.search, { session: S1, cwd: dir, query: "read" }),
        [],
        [["spy", spying(seen)]],
      );
      expect(
        seen.flatMap(({ tools }) => tools.map(({ tool, resume }) => [tool, resume])),
      ).toStrictEqual([
        ["read", "pico/files-tools/read"],
        ["edit", undefined],
        ["write", undefined],
      ]);
    }),
  );
});
