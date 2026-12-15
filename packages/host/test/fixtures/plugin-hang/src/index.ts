import * as Effect from "effect/Effect";
import { Plugin } from "@pico/kernel-api";

await new Promise(() => {});

export default Plugin.define(Plugin.api("acme/hang", {}), { setup: () => Effect.void });
