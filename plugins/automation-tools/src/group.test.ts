import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Actions } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { create, pico, S1, tempDir } from "../test/pico.ts";

it.effect(
  "names the automations group and its five tools in the system prompt and leaves them out of the request's tools",
  () =>
    Effect.gen(function* () {
      const rendered = yield* pico(
        yield* tempDir,
        Effect.andThen(create(), Actions.call(LoopApi.actions.render, { session: S1 })),
      );
      if (!("system" in rendered)) return yield* Effect.die("render answered NoSession");
      expect(
        rendered.tools.map(({ name }) => name).filter((name) => name.startsWith("automation_")),
      ).toEqual([]);
      expect(rendered.system).toContain(
        [
          "Deferred tools (tool_search finds, tool_run calls):",
          "- automations (automation_executions, automation_get, automation_interrupt, automation_list, automation_start): List, start, read and interrupt automations: workflows plugins define, such as a CI check.",
        ].join("\n"),
      );
    }),
);
