import * as Schema from "effect/Schema";
import { ModelRef } from "@usepico/models/api";

export const titleModel = {
  key: "pico/titles/model",
  title: "Title model",
  description:
    "The model that writes titles, as provider, model and effort. With None (null), the session's own model with its effort writes them. Pico asks pico/models whether the model exists before it saves one.",
  schema: Schema.NullOr(ModelRef),
  default: null,
} as const;
