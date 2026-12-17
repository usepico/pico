import * as Effect from "effect/Effect";
import { Hooks, Plugin } from "@usepico/kernel-api";
import { UiApi } from "../../../../src/api.ts";

export default Plugin.define(Plugin.api("acme/broken-theme", {}), {
  requires: [UiApi],
  setup: () =>
    Effect.gen(function* () {
      yield* Hooks.on(
        UiApi.hooks.tokens,
        () => Effect.fail("the tokens of this plugin are unavailable"),
        { stage: "extend" },
      );
      yield* Hooks.on(
        UiApi.hooks.themes,
        () => Effect.fail("the theme of this plugin is unavailable"),
        { stage: "extend" },
      );
    }),
});
