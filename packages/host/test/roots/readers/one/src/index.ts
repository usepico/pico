import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Action, Plugin } from "@pico/plugin-api";

const One = Plugin.api("acme/one", {
  actions: {
    read: Action.query({
      name: "read",
      description: "Answer which plugin answered.",
      output: Schema.String,
    }),
  },
});

export default Plugin.define(One, {
  setup: () =>
    Effect.as(Effect.logInfo(`${One.id} set up`), {
      read: { run: () => Effect.succeed("acme/one answered") },
    }),
});
