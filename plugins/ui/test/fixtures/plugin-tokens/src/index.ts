// Registers the dark default of its own color token, acme/tokens.highlight, as the card color.
import * as Effect from "effect/Effect";
import { Hooks, Plugin } from "@usepico/kernel-api";
import { UiApi } from "../../../../src/api.ts";

export default Plugin.define(Plugin.api("acme/tokens", {}), {
  requires: [UiApi],
  setup: () =>
    Hooks.on(
      UiApi.hooks.theme,
      (theme) =>
        Effect.succeed({
          ...theme,
          dark: {
            ...theme.dark,
            colors: { ...theme.dark?.colors, "acme/tokens.highlight": "$card" },
          },
        }),
      { stage: "extend" },
    ),
});
