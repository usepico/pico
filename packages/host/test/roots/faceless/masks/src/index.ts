import * as Effect from "effect/Effect";
import { Plugin } from "@pico/plugin-api";

const Masks = Plugin.api("test/masks", {});

const masked = new Error("the masks fixture replaces this message");
Object.defineProperty(masked, "message", { value: Object.create(null) });

export default {
  ...Plugin.define(Masks, { setup: () => Effect.logInfo(`${Masks.id} set up`) }),
  get setup(): never {
    throw masked;
  },
};
