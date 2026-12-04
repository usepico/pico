import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Plugin } from "@pico/plugin-api";

const Switch = Plugin.api("test/switch", {});

export default Plugin.define(Switch, {
  settings: Schema.Struct({ enabled: Schema.Boolean }),
  setup: () => Effect.logInfo(`${Switch.id} set up`),
});
