import * as Effect from "effect/Effect";
import { Hooks, Plugin } from "@usepico/kernel-api";
import { UiApi } from "../../../../src/api.ts";

export default Plugin.define(Plugin.api("aaa/theme", {}), {
  requires: [UiApi],
  setup: () =>
    Hooks.on(
      UiApi.hooks.themes,
      (themes) =>
        Effect.succeed([
          ...themes,
          { dark: { colors: { card: "#111111", "acme/tokens.highlight": "#ff0000" } } },
        ]),
      { stage: "extend" },
    ),
});
