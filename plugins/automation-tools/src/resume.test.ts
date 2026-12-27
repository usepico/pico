import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Actions, Hooks, Plugin } from "@usepico/kernel-api";
import { type ToolGroup, ToolsApi } from "@usepico/tools/api";
import { pico, S1, tempDir } from "../test/pico.ts";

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

describe("the automations tools", () => {
  it.effect("let a resumed run list and read again, and never start or interrupt again", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const seen: Array<ToolGroup> = [];
      yield* pico(
        dir,
        Actions.call(ToolsApi.actions.search, { session: S1, cwd: "/tmp/w", query: "automation" }),
        { more: [["spy", spying(seen)]] },
      );
      expect(
        seen
          .filter(({ group }) => group === "automations")
          .flatMap(({ tools }) => tools.map(({ tool, resume }) => [tool, resume])),
      ).toStrictEqual([
        ["automation_list", "pico/automation-tools/list"],
        ["automation_start", undefined],
        ["automation_executions", "pico/automation/list"],
        ["automation_get", "pico/automation-tools/get"],
        ["automation_interrupt", undefined],
      ]);
    }),
  );
});
