import type * as Duration from "effect/Duration";
import * as Schema from "effect/Schema";
import type { ActionName, CallId, PluginId, Seq, SessionId } from "./ids.ts";

export type Caller =
  | { readonly _tag: "Model"; readonly reply: Seq; readonly seen: Seq }
  | { readonly _tag: "Plugin"; readonly id: PluginId }
  | { readonly _tag: "Client" };

export interface Call<HasSession extends boolean = boolean> {
  readonly id: CallId;
  readonly action: ActionName;
  readonly session: HasSession extends true ? SessionId : SessionId | undefined;
  readonly by: Caller;
  readonly root: Caller;
  readonly parent?: CallId;
}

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
}

export const Outcome = Schema.Union([
  Schema.TaggedStruct("Success", { output: Schema.Json }),
  Schema.TaggedStruct("Failure", {
    code: Schema.Literals(["failed", "invalid", "denied", "interrupted", "timeout"]),
    message: Schema.String,
  }),
]);
export type Outcome = typeof Outcome.Type;
