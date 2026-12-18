import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Action, Hooks, Plugin } from "@usepico/kernel-api";
import { ViewOp } from "@usepico/ui-api";
import { UiApi } from "../../../../src/api.ts";

const AlphaApi = Plugin.api("acme/alpha", {
  actions: {
    view: Action.query({
      description: "Streams the view Alpha: one row with a button that calls acme/alpha/ping.",
      stream: true,
      output: ViewOp,
    }),
    badge: Action.query({
      description: "Streams Alpha's badge: one row with the text A.",
      stream: true,
      output: ViewOp,
    }),
    ping: Action.command({
      description: "Counts one ping and answers how many pings it has counted.",
      output: Schema.Int,
    }),
  },
});

export default Plugin.define(AlphaApi, {
  requires: [UiApi],
  setup: () =>
    Effect.gen(function* () {
      const pings = yield* Ref.make(0);
      yield* Hooks.on(
        UiApi.hooks.views,
        (views) =>
          Effect.succeed([
            ...views,
            { title: "Alpha", call: { action: AlphaApi.actions.view.name, input: {} } },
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
              key: "alpha",
              call: { action: AlphaApi.actions.badge.name, input: {} },
            },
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
                  rows: [
                    {
                      key: "ping",
                      order: "0",
                      node: {
                        t: "Pressable",
                        p: { onPress: { call: { action: AlphaApi.actions.ping.name, input: {} } } },
                        c: ["Ping"],
                      },
                    },
                  ],
                }),
                Stream.never,
              ),
            ),
        },
        badge: {
          run: () =>
            Effect.succeed(
              Stream.concat(
                Stream.succeed({
                  _tag: "Snapshot",
                  rows: [{ key: "text", order: "0", node: { t: "Text", c: ["A"] } }],
                }),
                Stream.never,
              ),
            ),
        },
        ping: { run: () => Ref.updateAndGet(pings, (count) => count + 1) },
      };
    }),
});
