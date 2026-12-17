import * as Schema from "effect/Schema";
import { Hook, Plugin } from "@usepico/kernel-api";
import { Call } from "@usepico/ui-api";

export const ServerApi = Plugin.api("pico/server", {
  hooks: {
    roots: Hook.define({
      description:
        "Collects the calls a client may start rendering from: each is an action name and its input. pico/server runs this hook on an empty list each time a client initializes, and answers the list to that client as its roots, in hook order and without choosing among them. A plugin that offers a UI entry point appends its call in an extend handler and keeps the calls already there. A handler that fails or returns a value the schema rejects is skipped, and its calls are left out. When the whole hook takes longer than 5 seconds, pico/server answers no roots.",
      value: Schema.Array(Call),
      onFailure: "skip",
    }),
  },
});
