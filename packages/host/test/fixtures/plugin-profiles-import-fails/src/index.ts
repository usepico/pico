import * as Effect from "effect/Effect";
import { Plugin } from "@usepico/kernel-api";

const explode = () => {
  throw new Error("cannot load");
};
explode();

export default Plugin.define(Plugin.api("pico/profiles", {}), { setup: () => Effect.void });
