import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Action, Plugin } from "@usepico/kernel-api";

const Api = Plugin.api("acme/void", {
  actions: {
    add: Action.command({ description: "Add.", output: Schema.Struct({}) }),
  },
});

export default Plugin.define(Api, { setup: () => Effect.void as never });
