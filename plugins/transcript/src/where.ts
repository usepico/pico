import * as Schema from "effect/Schema";
import { Kind } from "./entry.ts";

export const Where = Schema.TaggedStruct("In", {
  field: Schema.Literal("kind"),
  values: Schema.NonEmptyArray(Kind),
});
export type Where = typeof Where.Type;
