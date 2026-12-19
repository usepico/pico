import * as Schema from "effect/Schema";
import { Hook, Plugin } from "@usepico/kernel-api";
import { Call } from "@usepico/ui-api";

export const ServerApi = Plugin.api("pico/server", {
  hooks: {
    roots: Hook.define({
      description:
        "Runs on an empty list each time a client initializes, to collect the calls a client may start rendering from: an action name and its input. pico/server answers the list to that client as its roots, in hook order, without choosing among them. When the hook takes longer than 5 seconds, the client gets no roots.",
      value: Schema.Array(Call),
      onFailure: "skip",
    }),
  },
});
