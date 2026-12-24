// kernel-api-copy.test.ts bundles this plugin with its own copies of kernel-api and effect, as a
// plugin on disk is bundled.
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Action, ActionFailed, Denied, Plugin } from "@usepico/kernel-api";

class Impostor extends Schema.TaggedError<Impostor, { readonly brand: unique symbol }>()(
  "ActionFailed",
  { reason: Schema.String },
) {}

const fail = Action.command({ description: "Fail.", output: Schema.Struct({}) });
const stream = Action.query({ description: "Fail a stream.", stream: true, output: Schema.Int });

export const CopiedApi = Plugin.api("test/copied", {
  actions: {
    add: fail,
    deny: fail,
    plain: fail,
    malformed: fail,
    impostor: fail,
    error: fail,
    gate: stream,
    feed: stream,
  },
});

const failed = (error: unknown) => Effect.fail(error as ActionFailed);

export { ActionFailed };

export default Plugin.define(CopiedApi, {
  setup: () =>
    Effect.succeed({
      add: { run: () => Effect.fail(ActionFailed.failed("quota exceeded")) },
      deny: {
        run: () => Effect.fail(new ActionFailed({ reason: new Denied({ message: "not yours" }) })),
      },
      plain: {
        run: () => failed({ _tag: "ActionFailed", reason: { _tag: "Failed", message: "plain" } }),
      },
      malformed: { run: () => failed({ _tag: "ActionFailed", reason: { _tag: "Failed" } }) },
      impostor: { run: () => failed(new Impostor({ reason: "quota exceeded" })) },
      error: { run: () => failed(new Error("quota exceeded")) },
      gate: { run: () => Effect.fail(ActionFailed.failed("gate closed")) },
      feed: {
        run: () =>
          Effect.succeed(
            Stream.concat(Stream.make(1), Stream.fail(ActionFailed.failed("feed broke"))),
          ),
      },
    }),
});
