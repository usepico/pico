import * as Schema from "effect/Schema";
import { Node } from "./nodes.ts";

export const Row = Schema.Struct({ key: Schema.String, order: Schema.String, node: Node });
export type Row = typeof Row.Type;

export const ViewOp = Schema.Union([
  Schema.TaggedStruct("Snapshot", { rows: Schema.Array(Row) }),
  Schema.TaggedStruct("Put", { row: Row }),
  Schema.TaggedStruct("Drop", { key: Schema.String }),
]);
export type ViewOp = typeof ViewOp.Type;
