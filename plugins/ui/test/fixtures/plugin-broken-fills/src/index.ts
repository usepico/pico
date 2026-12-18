import * as Effect from "effect/Effect";
import { Hooks, Plugin } from "@usepico/kernel-api";
import { UiApi } from "../../../../src/api.ts";

export default Plugin.define(Plugin.api("acme/broken-fills", {}), {
  requires: [UiApi],
  setup: () =>
    Hooks.on(UiApi.hooks.fills, () => Effect.fail("the fills of this plugin are unavailable"), {
      stage: "extend",
    }),
});
