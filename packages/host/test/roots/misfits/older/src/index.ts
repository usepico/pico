import * as Effect from "effect/Effect";
import { Plugin } from "@pico/plugin-api";

const Older = Plugin.api("test/older", {});

const { defaultEnabled: _, ...older } = Plugin.define(Older, {
  setup: () => Effect.logInfo(`${Older.id} set up`),
});

export default older;
