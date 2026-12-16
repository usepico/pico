import * as Effect from "effect/Effect";
import { Plugin } from "@usepico/kernel-api";

const explode = () => {
  throw new Error("boom");
};
explode();

export default Plugin.define(Plugin.api("acme/boom", {}), { setup: () => Effect.void });
