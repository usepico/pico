import * as Effect from "effect/Effect";
import { Plugin } from "@pico/plugin-api";

const Trap = Plugin.api("test/trap", {});

export default {
  ...Plugin.define(Trap, { setup: () => Effect.logInfo(`${Trap.id} set up`) }),
  get setup(): never {
    throw new Error("the trap fixture's setup getter throws");
  },
};
