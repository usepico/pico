import * as Schema from "effect/Schema";
import { ModelRef } from "@usepico/models/api";

export const Settings = Schema.Struct({
  model: Schema.optionalKey(
    ModelRef.annotate({
      description:
        "The model that writes titles, as provider, model and effort. Unset: the session's own model with its effort.",
    }),
  ),
});
export type Settings = typeof Settings.Type;
