import * as Schema from "effect/Schema";
import { ModelRef } from "@usepico/models/api";

export const diagramModel = {
  key: "pico/mermaid/model",
  title: "Diagram repair model",
  description:
    "The model that fixes a mermaid diagram pico cannot draw, as provider, model and effort. With None (null), the session's own model with its effort fixes it. Pico asks pico/models whether the model exists before it saves one.",
  schema: Schema.NullOr(ModelRef),
  default: null,
} as const;
