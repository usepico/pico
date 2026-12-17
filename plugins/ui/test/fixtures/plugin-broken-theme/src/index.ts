// Its theme handler fails every time it runs.
import * as Effect from "effect/Effect";
import { Hooks, Plugin } from "@usepico/kernel-api";
import { UiApi } from "../../../../src/api.ts";

export default Plugin.define(Plugin.api("acme/broken-theme", {}), {
  requires: [UiApi],
  setup: () =>
    Hooks.on(UiApi.hooks.theme, () => Effect.fail("the theme of this plugin is unavailable"), {
      stage: "filter",
    }),
});
