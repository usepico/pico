import type * as Duration from "effect/Duration";
import * as Schema from "effect/Schema";
import { ActionName, PluginName } from "./names.ts";

export const CallId = Schema.NonEmptyString.pipe(Schema.brand("CallId"));
export type CallId = typeof CallId.Type;

export interface Frame {
  readonly id: CallId;
  readonly action: ActionName;
  readonly by: PluginName;
}

export interface Call extends Frame {
  readonly chain: ReadonlyArray<Frame>;
}

const FrameSchema = Schema.Struct({ id: CallId, action: ActionName, by: PluginName });
export const CallSchema: Schema.Codec<Call, unknown> = Schema.Struct({
  ...FrameSchema.fields,
  chain: Schema.Array(FrameSchema),
});

export class Failed extends Schema.TaggedError<Failed, { readonly brand: unique symbol }>()(
  "Failed",
  { message: Schema.String },
) {}

export class Invalid extends Schema.TaggedError<Invalid, { readonly brand: unique symbol }>()(
  "Invalid",
  { message: Schema.String },
) {}

export class Denied extends Schema.TaggedError<Denied, { readonly brand: unique symbol }>()(
  "Denied",
  { message: Schema.String },
) {}

export class Timeout extends Schema.TaggedError<Timeout, { readonly brand: unique symbol }>()(
  "Timeout",
  { message: Schema.String },
) {}

export class ActionFailed extends Schema.TaggedError<
  ActionFailed,
  { readonly brand: unique symbol }
>()("ActionFailed", {
  reason: Schema.Union([Failed, Invalid, Denied, Timeout]),
}) {
  static failed(message: string): ActionFailed {
    return new ActionFailed({ reason: new Failed({ message }) });
  }

  override get message() {
    return this.reason.message;
  }
}

export interface CallOptions {
  readonly timeout?: Duration.Duration;
  readonly under?: Call;
}

export const Outcome = Schema.Union([
  Schema.TaggedStruct("Success", { output: Schema.Json }),
  Schema.TaggedStruct("Failure", {
    code: Schema.Literals(["failed", "invalid", "denied", "interrupted", "timeout"]),
    message: Schema.String,
  }),
]);
export type Outcome = typeof Outcome.Type;
