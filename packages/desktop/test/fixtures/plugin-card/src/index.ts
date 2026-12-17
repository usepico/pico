import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { Action, Hooks, Plugin } from "@usepico/kernel-api";
import { UiApi } from "@usepico/ui/api";
import { ViewOp } from "@usepico/ui-api";

const CardApi = Plugin.api("acme/card", {
  actions: {
    view: Action.query({
      description: "Streams the view Card: one card colored with the theme's $card tokens.",
      stream: true,
      output: ViewOp,
    }),
  },
});

export default Plugin.define(CardApi, {
  requires: [UiApi],
  setup: () =>
    Effect.gen(function* () {
      yield* Hooks.on(
        UiApi.hooks.views,
        (views) =>
          Effect.succeed([
            ...views,
            { title: "Card", call: { action: CardApi.actions.view.name, input: {} } },
          ]),
        { stage: "extend" },
      );
      const card = {
        t: "View",
        p: {
          style: {
            padding: 16,
            margin: 8,
            borderRadius: "$radius",
            borderWidth: 1,
            borderColor: "$border",
            backgroundColor: "$card",
          },
        },
        c: [{ t: "Text", p: { style: { color: "$card-foreground" } }, c: ["A card on $card"] }],
      } as const;
      return {
        view: {
          run: () =>
            Effect.succeed(
              Stream.concat(
                Stream.succeed({
                  _tag: "Snapshot",
                  rows: [{ key: "card", order: "0", node: card }],
                } as const),
                Stream.never,
              ),
            ),
        },
      };
    }),
});
