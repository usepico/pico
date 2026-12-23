import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { ActionFailed } from "@usepico/kernel-api";

// A plugin bundled with its own kernel-api copy fails with that copy's ActionFailed class, so the
// kernel reads the shape: Schema.is(ActionFailed) would pass a class named ActionFailed whatever
// its reason, and decoding the reason checks its message.
const Shape = Schema.Struct({
  _tag: Schema.tag("ActionFailed"),
  reason: ActionFailed.fields.reason,
});

const decoded = Schema.decodeUnknownOption(Shape);

export const failedMessage = (error: unknown): Option.Option<string> =>
  Option.map(decoded(error), ({ reason }) => reason.message);
