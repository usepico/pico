import * as Schema from "effect/Schema";
import { bind, define } from "../hook.ts";

export const FirstOpen = bind(
  "pico/ui",
  "first-open",
  define({
    description:
      "The id of the preset a window lays out for its first Space when this device has no saved layout for the pico it connects to, or null for a blank Space. The value starts as null; pico/workspaces-ui sets its Chat preset at the extend stage. Handlers run by stage, then by plugin name, and the last value wins. The window waits for the plugins to load, then uses the preset if a loaded plugin offers that id, and else shows the blank Space. The window never waits for a plugin's Stream of handlers: the first open uses the handlers it has given when it settles, and a list it gives later changes only which preset an empty Panel lists first. A handler that throws or returns a value other than a string or null is skipped.",
    value: Schema.NullOr(Schema.String),
    onFailure: "skip",
  }),
);
