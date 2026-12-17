import * as Schema from "effect/Schema";
import { Action, Plugin } from "@usepico/kernel-api";
import { Fetch, ViewOp } from "@usepico/ui-api";

export const LayoutApi = Plugin.api("pico/layout", {
  actions: {
    root: Action.query({
      description:
        "Streams the root of pico's screen: one Snapshot whose one row, with key root, is a Theme node with the table pico/ui/theme answers, around a Device node, which runs pico/layout's Tabs component on the views pico/ui/list answers. pico/layout calls both actions each time a client subscribes. The stream sends nothing after the Snapshot and stays open until the subscriber ends it. pico/layout adds this action to pico/server's roots, so a client finds it when it initializes.",
      stream: true,
      output: ViewOp,
    }),
    device: Action.query({
      description:
        "Answers the source of pico/layout's device code, the module the Device node of pico/layout/root names, when sha256 is that source's SHA-256. Fails when sha256 names any other source.",
      input: Schema.Struct({
        sha256: Fetch.fields.sha256.annotate({
          description: "The SHA-256 of the source, in lowercase hex",
        }),
      }),
      output: Schema.String,
    }),
  },
});
