import * as Effect from "effect/Effect";
import { Plugin } from "@pico/plugin-api";

const Twin = Plugin.api("test/twin", {});

export default Plugin.define(Twin, { setup: () => Effect.logInfo(`${Twin.id} set up`) });
