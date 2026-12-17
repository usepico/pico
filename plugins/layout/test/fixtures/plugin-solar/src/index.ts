import * as Effect from "effect/Effect";
import { Hooks, Plugin } from "@usepico/kernel-api";
import { UiApi } from "@usepico/ui/api";

export default Plugin.define(Plugin.api("acme/solar", {}), {
  requires: [UiApi],
  setup: () =>
    Hooks.on(
      UiApi.hooks.themes,
      (themes) => Effect.succeed([...themes, { dark: { colors: { card: "#073642" } } }]),
      { stage: "extend" },
    ),
});
