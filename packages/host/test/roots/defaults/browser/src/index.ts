import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Plugin } from "@pico/plugin-api";
import { Browser } from "./api.ts";

export default Plugin.define(Browser, {
  defaultEnabled: false,
  settings: Schema.Struct({
    headless: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(true))),
  }),
  setup: (settings) => Effect.logInfo(`${Browser.id} set up`, { settings }),
});
