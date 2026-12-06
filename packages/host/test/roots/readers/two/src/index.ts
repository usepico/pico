import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Action, Plugin } from "@pico/plugin-api";

const Two = Plugin.api("acme/two", {
  actions: {
    read: Action.query({
      name: "read",
      description: "Answer which plugin answered.",
      output: Schema.String,
    }),
  },
});

export default Plugin.define(Two, {
  setup: () =>
    Effect.as(Effect.logInfo(`${Two.id} set up`), {
      read: { run: () => Effect.succeed("acme/two answered") },
    }),
});
