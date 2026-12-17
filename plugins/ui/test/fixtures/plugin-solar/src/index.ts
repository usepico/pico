// A theme plugin: sets the dark card color to solarized base02.
import * as Effect from "effect/Effect";
import { Hooks, Plugin } from "@usepico/kernel-api";
import { UiApi } from "../../../../src/api.ts";

export default Plugin.define(Plugin.api("acme/solar", {}), {
  requires: [UiApi],
  setup: () =>
    Hooks.on(
      UiApi.hooks.theme,
      (theme) =>
        Effect.succeed({
          ...theme,
          dark: { ...theme.dark, colors: { ...theme.dark?.colors, card: "#073642" } },
        }),
      { stage: "filter" },
    ),
});
