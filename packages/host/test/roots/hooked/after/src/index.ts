import * as Effect from "effect/Effect";
import { Decision, Hooks, Plugin, PluginData } from "@pico/plugin-api";
import { homeOf, hookLogAt } from "../../../../hook-log.ts";

const After = Plugin.api("test/after", {});

export default Plugin.define(After, {
  setup: () =>
    Effect.gen(function* () {
      const log = hookLogAt(homeOf(yield* PluginData.dir));
      yield* Hooks.actionCall.on(
        { _tag: "Eq", target: "/action", is: "probe_ping" },
        (_call, input) => Effect.sync(() => (log.push(After.id), Decision.continue(input))),
        { after: "*" },
      );
    }),
});
