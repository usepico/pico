import * as Effect from "effect/Effect";
import { Plugin } from "@pico/plugin-api";

const Reads = Plugin.api("test/reads", {});

export default {
  ...Plugin.define(Reads, { setup: () => Effect.logInfo(`${Reads.id} set up`) }),
  get setup(): never {
    throw Object.create(null);
  },
};
