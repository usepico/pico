import * as Schema from "effect/Schema";
import { Revision } from "./revision.ts";

export const WriteResult = Schema.Union([
  Schema.TaggedStruct("Written", { revision: Revision }),
  Schema.TaggedStruct("Conflict", { revision: Revision }),
]);
export type WriteResult = typeof WriteResult.Type;
