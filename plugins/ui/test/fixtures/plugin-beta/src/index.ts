// Adds the view Beta, whose one row is the text Beta.
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { Action, Hooks, Plugin } from "@usepico/kernel-api";
import { ViewOp } from "@usepico/ui-api";
import { UiApi } from "../../../../src/api.ts";

const BetaApi = Plugin.api("acme/beta", {
  actions: {
    view: Action.query({
      description: "Streams the view Beta: one row with the text Beta.",
      stream: true,
      output: ViewOp,
    }),
  },
});

export default Plugin.define(BetaApi, {
  requires: [UiApi],
  setup: () =>
    Effect.gen(function* () {
      yield* Hooks.on(
        UiApi.hooks.views,
        (views) =>
          Effect.succeed([
            ...views,
            { title: "Beta", call: { action: BetaApi.actions.view.name, input: {} } },
          ]),
        { stage: "extend" },
      );
      return {
        view: {
          run: () =>
            Effect.succeed(
              Stream.concat(
                Stream.succeed({
                  _tag: "Snapshot",
                  rows: [{ key: "text", order: "0", node: { t: "Text", c: ["Beta"] } }],
                }),
                Stream.never,
              ),
            ),
        },
      };
    }),
});
