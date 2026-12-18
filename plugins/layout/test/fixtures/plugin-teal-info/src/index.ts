import * as Effect from "effect/Effect";
import { Hooks, Plugin } from "@usepico/kernel-api";
import { UiApi } from "@usepico/ui/api";

const colors = { info: "#008080" };

export default Plugin.define(Plugin.api("acme/teal-info", {}), {
  requires: [UiApi],
  setup: () =>
    Hooks.on(
      UiApi.hooks.themes,
      (themes) => Effect.succeed([...themes, { light: { colors }, dark: { colors } }]),
      { stage: "extend" },
    ),
});
