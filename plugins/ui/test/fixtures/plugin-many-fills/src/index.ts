import * as Effect from "effect/Effect";
import { Hooks, Plugin } from "@usepico/kernel-api";
import { UiApi } from "../../../../src/api.ts";

export const keys = ["k", "j", "i", "h", "g", "f", "e", "d", "c", "b", "a", "z"];

export default Plugin.define(Plugin.api("acme/many-fills", {}), {
  requires: [UiApi],
  setup: () =>
    Hooks.on(
      UiApi.hooks.fills,
      (fills) =>
        Effect.succeed([
          ...fills,
          ...keys.map((key) => ({
            slot: "acme/many-fills/list",
            key,
            call: { action: "acme/many-fills/item", input: { key } },
          })),
        ]),
      { stage: "extend" },
    ),
});
