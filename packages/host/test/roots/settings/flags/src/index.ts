import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Plugin } from "@pico/plugin-api";

export default Plugin.define(Plugin.api("test/flags", {}), {
  settings: Schema.Record(Schema.String, Schema.Boolean),
  setup: () => Effect.void,
});
