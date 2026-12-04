import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Plugin } from "@pico/plugin-api";

const Lazy = Plugin.api("test/lazy", {});

export default Plugin.define(Lazy, {
  settings: Schema.suspend(() => Schema.Struct({ enabled: Schema.optionalKey(Schema.Boolean) })),
  setup: (settings) => Effect.logInfo(`${Lazy.id} set up`, { settings }),
});
