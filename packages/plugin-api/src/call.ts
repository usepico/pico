import type * as Duration from "effect/Duration";
import * as Schema from "effect/Schema";
import { Json } from "./content.ts";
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

export class ActionFailed extends Schema.TaggedError<
  ActionFailed,
  { readonly brand: unique symbol }
>()("ActionFailed", {
  message: Schema.String,
}) {}

export interface CallOptions {
  readonly timeout?: Duration.Duration;
}

export const Outcome = Schema.Union([
  Schema.TaggedStruct("Success", { output: Json }),
  Schema.TaggedStruct("Failure", {
    code: Schema.Literals(["failed", "invalid", "denied", "interrupted", "timeout"]),
    message: Schema.String,
  }),
]);
export type Outcome = typeof Outcome.Type;
