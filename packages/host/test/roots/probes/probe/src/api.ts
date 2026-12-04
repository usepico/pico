import * as Schema from "effect/Schema";
import { Action, Plugin } from "@pico/plugin-api";

export const Probe = Plugin.api("test/probe", {
  actions: {
    ping: Action.query({ description: "Answer pong.", expose: "eager", output: Schema.String }),
  },
});
