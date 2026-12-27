import * as Schema from "effect/Schema";
import { ModelError, ModelRef, Usage } from "@usepico/models/api";

export const completionKind = "completion";

export const CompletionEntry = Schema.Union([
  Schema.Struct({ purpose: Schema.String, model: ModelRef, usage: Usage }),
  Schema.Struct({ purpose: Schema.String, model: ModelRef, error: ModelError }),
]);
export type CompletionEntry = typeof CompletionEntry.Type;
