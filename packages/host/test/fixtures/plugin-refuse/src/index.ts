import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Action, ActionFailed, Plugin } from "@pico/kernel-api";

const Api = Plugin.api("acme/refuse", {
  actions: {
    add: Action.command({ description: "Refuse.", output: Schema.Struct({}) }),
    gate: Action.query({ description: "Refuse to start.", stream: true, output: Schema.Int }),
    feed: Action.query({ description: "Fail after one item.", stream: true, output: Schema.Int }),
  },
});

export default Plugin.define(Api, {
  setup: () =>
    Effect.succeed({
      add: { run: () => Effect.fail(ActionFailed.failed("quota exceeded")) },
      gate: { run: () => Effect.fail(ActionFailed.failed("gate closed")) },
      feed: {
        run: () =>
          Effect.succeed(
            Stream.concat(Stream.make(1), Stream.fail(ActionFailed.failed("feed broke"))),
          ),
      },
    }),
});
