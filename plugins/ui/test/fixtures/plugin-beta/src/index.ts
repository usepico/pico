import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Action, Hooks, Plugin } from "@usepico/kernel-api";
import { ViewOp } from "@usepico/ui-api";
import { UiApi } from "../../../../src/api.ts";

const viewOf = (description: string) => Action.query({ description, stream: true, output: ViewOp });

const BetaApi = Plugin.api("acme/beta", {
  actions: {
    view: viewOf("Streams the view Beta: one row with the text Beta."),
    inspect: viewOf("Streams the view Inspector: one row with the text Inspector."),
    notes: viewOf("Streams the view Notes: one row with the text Notes."),
    badge: viewOf("Streams Beta's badge: one row with the text B."),
    status: viewOf("Streams Beta's status: one row with the text Beta is up."),
    title: Action.query({
      description: "Answers the title of the view Inspector.",
      output: Schema.String,
    }),
  },
});

const text = (words: string) => ({
  run: () =>
    Effect.succeed(
      Stream.concat(
        Stream.succeed({
          _tag: "Snapshot" as const,
          rows: [{ key: "text", order: "0", node: { t: "Text" as const, c: [words] } }],
        }),
        Stream.never,
      ),
    ),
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
            {
              title: "Inspector",
              call: { action: BetaApi.actions.inspect.name, input: {} },
              kind: "tool",
              label: BetaApi.actions.title.name,
            },
            {
              title: "Notes",
              call: { action: BetaApi.actions.notes.name, input: {} },
              kind: "document",
            },
          ]),
        { stage: "extend" },
      );
      yield* Hooks.on(
        UiApi.hooks.fills,
        (fills) =>
          Effect.succeed([
            ...fills,
            {
              slot: "pico/layout/strip-end",
              key: "beta",
              call: { action: BetaApi.actions.badge.name, input: {} },
            },
            {
              slot: "pico/layout/status",
              key: "beta",
              call: { action: BetaApi.actions.status.name, input: {} },
            },
          ]),
        { stage: "extend" },
      );
      return {
        view: text("Beta"),
        inspect: text("Inspector"),
        notes: text("Notes"),
        badge: text("B"),
        status: text("Beta is up"),
        title: { run: () => Effect.succeed("Inspector") },
      };
    }),
});
