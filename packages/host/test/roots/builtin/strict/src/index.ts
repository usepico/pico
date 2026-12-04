import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Plugin } from "@pico/plugin-api";
import { Strict } from "./api.ts";

export default Plugin.define(Strict, {
  settings: Schema.Struct({ limit: Schema.Int }),
  setup: (settings) => Effect.logInfo(`${Strict.id} set up`, { settings }),
});
