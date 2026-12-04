import * as Effect from "effect/Effect";
import { Plugin } from "@pico/plugin-api";
import { Strict } from "../../strict/src/api.ts";

const Needy = Plugin.api("test/needy", {});

export default Plugin.define(Needy, {
  requires: [Strict],
  setup: () => Effect.logInfo(`${Needy.id} set up`),
});
