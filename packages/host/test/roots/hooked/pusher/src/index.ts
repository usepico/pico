import * as Effect from "effect/Effect";
import { Decision, Hooks, Plugin } from "@pico/plugin-api";

const Pusher = Plugin.api("acme/pusher", {});

export default Plugin.define(Pusher, {
  setup: () =>
    Hooks.actionCall.on(
      { _tag: "Exists", target: "/action" },
      (_call, input) => Effect.succeed(Decision.continue(input)),
      { before: [Plugin.api("test/first", {}).id] },
    ),
});
