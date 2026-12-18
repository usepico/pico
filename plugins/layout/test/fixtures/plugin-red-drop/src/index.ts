import * as Effect from "effect/Effect";
import { Hooks, Plugin } from "@usepico/kernel-api";
import { UiApi } from "@usepico/ui/api";

const colors = { "pico/layout.drop": "#ff0000" };

export default Plugin.define(Plugin.api("acme/red-drop", {}), {
  requires: [UiApi],
  setup: () =>
    Hooks.on(
      UiApi.hooks.themes,
      (themes) => Effect.succeed([...themes, { light: { colors }, dark: { colors } }]),
      { stage: "extend" },
    ),
});
