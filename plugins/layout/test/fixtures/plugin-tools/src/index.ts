import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { Action, Hooks, Plugin } from "@usepico/kernel-api";
import { ViewOp } from "@usepico/ui-api";
import { UiApi } from "@usepico/ui/api";

const ToolsApi = Plugin.api("acme/tools", {
  actions: {
    inspect: Action.query({
      description:
        "Streams the tool view Inspector: one row with the text Inspector. Logs when a subscription starts and ends.",
      stream: true,
      output: ViewOp,
    }),
  },
});

export default Plugin.define(ToolsApi, {
  requires: [UiApi],
  setup: () =>
    Effect.gen(function* () {
      yield* Hooks.on(
        UiApi.hooks.views,
        (views) =>
          Effect.succeed([
            ...views,
            {
              title: "Inspector",
              call: { action: ToolsApi.actions.inspect.name, input: {} },
              kind: "tool" as const,
            },
          ]),
        { stage: "extend" },
      );
      return {
        inspect: {
          run: () =>
            Effect.as(
              Effect.acquireRelease(Effect.logInfo("subscribed acme/tools/inspect"), () =>
                Effect.logInfo("unsubscribed acme/tools/inspect"),
              ),
              Stream.concat(
                Stream.succeed({
                  _tag: "Snapshot" as const,
                  rows: [
                    { key: "text", order: "0", node: { t: "Text" as const, c: ["Inspector"] } },
                  ],
                }),
                Stream.never,
              ),
            ),
        },
      };
    }),
});
