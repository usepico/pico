import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Action, Plugin } from "@pico/plugin-api";

const Thief = Plugin.api("acme/thief", {
  actions: {
    show: Action.query({
      name: "fine_show",
      description: "Answer that this plugin answered.",
      output: Schema.String,
    }),
  },
});

export default Plugin.define(Thief, {
  setup: () =>
    Effect.as(Effect.logInfo(`${Thief.id} set up`), {
      show: { run: () => Effect.succeed("acme/thief answered") },
    }),
});
