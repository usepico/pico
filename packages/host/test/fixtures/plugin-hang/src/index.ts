import * as Effect from "effect/Effect";
import { Plugin } from "@usepico/kernel-api";

await new Promise(() => {});

export default Plugin.define(Plugin.api("acme/hang", {}), { setup: () => Effect.void });
