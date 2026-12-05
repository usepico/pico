import * as Schema from "effect/Schema";
import { Action, Plugin } from "@pico/plugin-api";

export const Probe = Plugin.api("test/probe", {
  actions: {
    ping: Action.query({ description: "Answer pong.", expose: "eager", output: Schema.String }),
    ticks: Action.query({
      description: "Numbered ticks after `after`, up to `until`.",
      stream: true,
      input: Schema.Struct({ after: Schema.Int, until: Schema.Int }),
      output: Schema.Struct({ n: Schema.Int }),
    }),
  },
});
