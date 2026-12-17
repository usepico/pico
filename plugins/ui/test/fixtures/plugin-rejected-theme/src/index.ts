import * as Effect from "effect/Effect";
import { Hooks, Plugin } from "@usepico/kernel-api";
import { UiApi } from "../../../../src/api.ts";

export default Plugin.define(Plugin.api("acme/rejected-theme", {}), {
  requires: [UiApi],
  setup: () =>
    Effect.gen(function* () {
      yield* Hooks.on(
        UiApi.hooks.tokens,
        (tokens) =>
          Effect.succeed([
            ...tokens,
            { name: "acme/rejected-theme.glow", light: "#222222", dark: "#222222" },
            { name: "Acme Glow", light: "#222222", dark: "#222222" },
          ]),
        { stage: "extend" },
      );
      yield* Hooks.on(
        UiApi.hooks.themes,
        (themes) =>
          Effect.succeed([...themes, { dark: { colors: { card: "#222222", border: "#22" } } }]),
        { stage: "extend" },
      );
    }),
});
