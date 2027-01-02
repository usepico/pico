import * as Effect from "effect/Effect";
import { Hooks, Plugin } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";

export const holdRuns = Plugin.define(Plugin.api("pico/hold-runs", {}), {
  defaultEnabled: false,
  requires: [LoopApi],
  setup: () =>
    Effect.as(
      Hooks.on(LoopApi.hooks["resume-runs"], () => Effect.succeed({ resume: false }), {
        stage: "extend",
      }),
      {},
    ),
});

export default holdRuns;
