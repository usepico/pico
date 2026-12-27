import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Actions, Hooks, Plugin } from "@usepico/kernel-api";
import { type ToolGroup, ToolsApi } from "@usepico/tools/api";
import { asUi, S1, scriptedModels } from "../test/jobs.ts";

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

describe("the jobs tools", () => {
  it.effect("let a resumed run list and wait again, and never cancel again", () =>
    Effect.gen(function* () {
      const models = yield* scriptedModels;
      const seen: Array<ToolGroup> = [];
      yield* asUi(
        models,
        Actions.call(ToolsApi.actions.search, { session: S1, cwd: "/tmp/w", query: "job" }),
        { more: [["spy", spying(seen)]] },
      );
      expect(
        seen.flatMap(({ tools }) => tools.map(({ tool, resume }) => [tool, resume])),
      ).toStrictEqual([
        ["jobs", "pico/jobs/list"],
        ["wait", "pico/jobs/wait"],
        ["cancel", undefined],
      ]);
    }),
  );
});
