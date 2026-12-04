import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Plugin } from "@pico/plugin-api";

const Either = Plugin.api("test/either", {});

export default Plugin.define(Either, {
  settings: Schema.Union([
    Schema.Struct({ mode: Schema.Literal("plain") }),
    Schema.Struct({
      mode: Schema.Literal("switched"),
      enabled: Schema.optionalKey(Schema.Boolean),
    }),
  ]),
  setup: (settings) => Effect.logInfo(`${Either.id} set up`, { settings }),
});
