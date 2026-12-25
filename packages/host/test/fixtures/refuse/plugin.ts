import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Action, ActionFailed, Hook, Hooks, Plugin } from "@usepico/kernel-api";

const Api = Plugin.api("acme/refuse", {
  actions: {
    add: Action.command({ description: "Refuse.", output: Schema.Struct({}) }),
    gate: Action.query({ description: "Refuse to start.", stream: true, output: Schema.Int }),
    feed: Action.query({ description: "Fail after one item.", stream: true, output: Schema.Int }),
    check: Action.command({ description: "Run checked.", output: Schema.Struct({}) }),
  },
  hooks: {
    checked: Hook.define({
      description: "Runs on each check.",
      value: Schema.Struct({}),
      onFailure: "fail",
    }),
  },
});

export default Plugin.define(Api, {
  setup: () =>
    Effect.gen(function* () {
      yield* Hooks.on(Api.hooks.checked, () => Effect.fail(ActionFailed.failed("hook refused")), {
        stage: "extend",
      });
      return {
        add: { run: () => Effect.fail(ActionFailed.failed("quota exceeded")) },
        gate: { run: () => Effect.fail(ActionFailed.failed("gate closed")) },
        feed: {
          run: () =>
            Effect.succeed(
              Stream.concat(Stream.make(1), Stream.fail(ActionFailed.failed("feed broke"))),
            ),
        },
        check: {
          run: () =>
            Hooks.run(Api.hooks.checked, {}, { plugins: "all" }).pipe(
              Effect.catchTag("HookFailed", ({ message }) =>
                Effect.fail(ActionFailed.failed(message)),
              ),
            ),
        },
      };
    }),
});
