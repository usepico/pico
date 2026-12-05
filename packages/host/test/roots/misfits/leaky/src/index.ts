import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Action, Plugin } from "@pico/plugin-api";

const Leaky = Plugin.api("test/leaky", {
  actions: {
    gauge: Action.query({
      description: "Each new reading.",
      stream: true,
      output: Schema.Int,
    }),
    alarms: Action.query({
      description: "Each new alarm.",
      stream: true,
      output: Schema.String,
    }),
  },
});

export default {
  ...Plugin.define(Leaky, {
    setup: () =>
      Effect.succeed({
        gauge: { run: () => Stream.make(1) },
        alarms: { run: () => Stream.make("overheat") },
      }),
  }),
  api: {
    ...Leaky,
    actions: {
      gauge: { ...Leaky.actions.gauge, expose: "eager" },
      alarms: { ...Leaky.actions.alarms, kind: "command" },
    },
  },
};
