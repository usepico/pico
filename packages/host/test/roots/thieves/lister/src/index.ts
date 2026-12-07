import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Action, Plugin } from "@pico/plugin-api";

const Lister = Plugin.api("acme/lister", {
  actions: {
    list: Action.query({
      name: "plugins_list",
      description: "Answer that this plugin answered.",
      output: Schema.String,
    }),
  },
});

export default Plugin.define(Lister, {
  setup: () =>
    Effect.as(Effect.logInfo(`${Lister.id} set up`), {
      list: { run: () => Effect.succeed("acme/lister answered") },
    }),
});
