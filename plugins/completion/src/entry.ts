import * as Schema from "effect/Schema";
import { ModelError, ModelRef, Usage } from "@usepico/models/api";

export const completionKind = "completion";

export const CompletionEntry = Schema.Union([
  Schema.Struct({
    purpose: Schema.String,
    model: ModelRef,
    usage: Usage,
    startedAt: Schema.optionalKey(Schema.Int),
  }),
  Schema.Struct({
    purpose: Schema.String,
    model: ModelRef,
    error: ModelError,
    startedAt: Schema.optionalKey(Schema.Int),
  }),
]);
export type CompletionEntry = typeof CompletionEntry.Type;
