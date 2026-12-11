import * as Schema from "effect/Schema";
import { PluginName } from "@pico/kernel-api";
import { InputId, Seq, SessionId } from "./ids.ts";

export const InputData = Schema.Struct({ id: InputId, from: PluginName, text: Schema.String });
export type InputData = typeof InputData.Type;

export const Entry = Schema.Struct({
  seq: Seq,
  session: SessionId,
  at: Schema.Int,
  kind: Schema.Literal("input"),
  data: InputData,
});
export type Entry = typeof Entry.Type;
