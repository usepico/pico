import * as Schema from "effect/Schema";
import { LoopApi } from "@usepico/loop/api";
import { Usage } from "@usepico/models/api";
import { Seq } from "@usepico/transcript/api";
import { ThreadId } from "./thread-id.ts";

export const asideKind = "aside";

export const Asked = Schema.TaggedStruct("Asked", {
  thread: ThreadId,
  question: Schema.String,
  answer: Schema.String,
  through: Seq,
  usage: Usage,
});
export type Asked = typeof Asked.Type;

export const Shared = Schema.TaggedStruct("Shared", {
  thread: ThreadId,
  note: Schema.optionalKey(Schema.String),
  text: Schema.String,
  input: LoopApi.actions.notify.output,
  usage: Usage,
});
export type Shared = typeof Shared.Type;

export const AsideEntry = Schema.Union([Asked, Shared]);
export type AsideEntry = typeof AsideEntry.Type;
