import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Plugin } from "@pico/plugin-api";

export default Plugin.define(Plugin.api("test/texts", {}), {
  settings: Schema.Record(
    Schema.String,
    Schema.Union([
      Schema.String,
      Schema.Array(Schema.String),
      Schema.Record(Schema.String, Schema.String),
    ]),
  ),
  setup: () => Effect.void,
});
