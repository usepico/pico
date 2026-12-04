import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Plugin } from "@pico/plugin-api";

const Cyclic = Plugin.api("test/cyclic", {});

const Settings: Schema.Codec<{ readonly label: string }> = Schema.Union([
  Schema.Struct({ label: Schema.String }),
  Schema.suspend(() => Settings),
]);

export default Plugin.define(Cyclic, {
  settings: Settings,
  setup: (settings) => Effect.logInfo(`${Cyclic.id} set up`, { settings }),
});
