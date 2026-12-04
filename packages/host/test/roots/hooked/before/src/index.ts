import * as Effect from "effect/Effect";
import { Decision, Hooks, Plugin, PluginData } from "@pico/plugin-api";
import { homeOf, hookLogAt } from "../../../../hook-log.ts";

const Before = Plugin.api("test/before", {});

export default Plugin.define(Before, {
  setup: () =>
    Effect.gen(function* () {
      const log = hookLogAt(homeOf(yield* PluginData.dir));
      yield* Hooks.context({ init: Effect.succeed, entry: Effect.succeed });
      yield* Hooks.actionCall.on({ _tag: "Exists", target: "/action" }, (_call, input) =>
        Effect.sync(() => (log.push(Before.id), Decision.continue(input))),
      );
    }),
});
