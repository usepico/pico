import * as Effect from "effect/Effect";
import { Plugin } from "@pico/plugin-api";

export default Plugin.define(Plugin.api("pico/config", {}), { setup: () => Effect.void });
