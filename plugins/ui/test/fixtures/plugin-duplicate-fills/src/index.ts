import * as Effect from "effect/Effect";
import { Hooks, Plugin } from "@usepico/kernel-api";
import { UiApi } from "../../../../src/api.ts";

const badge = { action: "acme/duplicate-fills/badge", input: {} };

export default Plugin.define(Plugin.api("acme/duplicate-fills", {}), {
  requires: [UiApi],
  setup: () =>
    Hooks.on(
      UiApi.hooks.fills,
      (fills) =>
        Effect.succeed([
          ...fills,
          { slot: "pico/layout/strip-end", key: "alpha", call: badge },
          { slot: "pico/layout/strip-end", key: "alpha", call: { ...badge, input: { n: 2 } } },
        ]),
      { stage: "extend" },
    ),
});
