import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Plugin } from "@pico/plugin-api";

export default Plugin.define(Plugin.api("test/clock", {}), {
  settings: Schema.Struct({
    since: Schema.Date,
    at: Schema.String,
    limit: Schema.Number,
    every: Schema.Int,
  }),
  setup: () => Effect.void,
});
