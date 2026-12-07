import * as Effect from "effect/Effect";
import { Decision, Hooks, Plugin } from "@pico/plugin-api";

const First = Plugin.api("test/first", {});

export default Plugin.define(First, {
  setup: () =>
    Hooks.actionCall.on(
      { _tag: "Exists", target: "/action" },
      (_call, input) => Effect.succeed(Decision.continue(input)),
      { before: "*" },
    ),
});
