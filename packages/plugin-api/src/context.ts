import * as Schema from "effect/Schema";
import type { ActionSpec } from "./action.ts";
import { Part, ReplyPart } from "./content.ts";
import { CallId, type PluginId, Seq, type SessionId } from "./ids.ts";
import { ModelRef } from "./model.ts";

export interface Context {
  readonly session: { readonly id: SessionId; readonly parent?: SessionId; readonly cwd: string };
  readonly model?: ModelRef;
  readonly system: ReadonlyArray<{ readonly key: string; readonly text: string }>;
  readonly actions: ReadonlyArray<ActionSpec>;
  readonly messages: ReadonlyArray<Message>;
  readonly state: { readonly [plugin: PluginId]: unknown };
}

export const Message = Schema.Union([
  Schema.Struct({ role: Schema.Literal("user"), seq: Seq, parts: Schema.Array(Part) }),
  Schema.Struct({
    role: Schema.Literal("assistant"),
    seq: Seq,
    model: ModelRef,
    parts: Schema.Array(ReplyPart),
    native: Schema.optionalKey(Schema.Json),
  }),
  Schema.Struct({
    role: Schema.Literal("result"),
    seq: Seq,
    call: CallId,
    failed: Schema.Boolean,
    parts: Schema.Array(Part),
  }),
]);
export type Message = typeof Message.Type;
