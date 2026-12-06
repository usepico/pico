import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Plugin } from "@pico/plugin-api";

export default Plugin.define(Plugin.api("test/strict", {}), {
  settings: Schema.Struct({ mode: Schema.String }),
  setup: () => Effect.void,
});
