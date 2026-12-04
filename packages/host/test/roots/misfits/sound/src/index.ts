import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Action, Plugin } from "@pico/plugin-api";

const Sound = Plugin.api("test/sound", {
  actions: {
    ping: Action.query({
      description: "Answer pong.",
      output: Schema.String,
    }),
  },
});

export default Plugin.define(Sound, {
  settings: Schema.Union([
    Schema.Struct({ mode: Schema.Literal("plain") }),
    Schema.Struct({
      mode: Schema.Literal("nested"),
      feature: Schema.Struct({ enabled: Schema.Boolean }),
    }),
  ]),
  setup: (settings) =>
    Effect.as(Effect.logInfo(`${Sound.id} set up`, { settings }), {
      ping: { run: () => Effect.succeed("pong") },
    }),
});
