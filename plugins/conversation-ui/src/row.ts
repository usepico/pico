import * as Schema from "effect/Schema";
import { ActionName } from "@usepico/kernel-api";
import { Seq } from "@usepico/transcript/api";

// A row's type is named like an action, <scope>/<plugin>/<name>, and belongs to that plugin.
export const Row = Schema.Struct({
  key: Schema.String,
  type: ActionName,
  seqs: Schema.Array(Seq),
  data: Schema.Json,
});
export type Row = typeof Row.Type;
