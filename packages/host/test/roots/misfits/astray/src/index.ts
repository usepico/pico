import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Action, Plugin } from "@pico/plugin-api";

const Astray = Plugin.api("test/astray", {
  actions: {
    ping: Action.query({
      description: "Answer pong.",
      output: Schema.String,
    }),
  },
});

export default {
  ...Plugin.define(Astray, {
    setup: () =>
      Effect.as(Effect.logInfo(`${Astray.id} set up`), {
        ping: { run: () => Effect.succeed("pong") },
      }),
  }),
  api: { ...Astray, actions: { ping: { ...Astray.actions.ping, plugin: "test/other" } } },
};
