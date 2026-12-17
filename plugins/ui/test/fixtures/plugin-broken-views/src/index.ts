// Its views handler fails every time it runs.
import * as Effect from "effect/Effect";
import { Hooks, Plugin } from "@usepico/kernel-api";
import { UiApi } from "../../../../src/api.ts";

export default Plugin.define(Plugin.api("acme/broken-views", {}), {
  requires: [UiApi],
  setup: () =>
    Hooks.on(UiApi.hooks.views, () => Effect.fail("the views of this plugin are unavailable"), {
      stage: "extend",
    }),
});
