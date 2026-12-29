import * as Schema from "effect/Schema";
import { bind, define } from "../hook.ts";

export const FirstOpen = bind(
  "pico/ui",
  "first-open",
  define({
    description:
      "The id of the preset a window lays out for its first Space when this device has no saved layout for the pico it connects to, or null for a blank Space. The value starts as null; pico/workspaces-ui sets its Chat preset at the extend stage, so a handler at a later stage or of another plugin decides. The window waits for the plugins to load, then uses the preset if a loaded plugin offers that id, and else shows the blank Space. A handler that throws or returns a value other than a string or null is skipped.",
    value: Schema.NullOr(Schema.String),
    onFailure: "skip",
  }),
);
