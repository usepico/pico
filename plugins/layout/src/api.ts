import * as Schema from "effect/Schema";
import { Action, Plugin } from "@usepico/kernel-api";
import { Fetch, ViewOp } from "@usepico/ui-api";

export const LayoutApi = Plugin.api("pico/layout", {
  actions: {
    root: Action.query({
      description:
        "Streams the root of pico's screen. It starts with a Snapshot whose one row, with key root, is a Theme node with the table pico/ui/theme answers, around a Device node that runs pico/layout's Tabs component on the views pico/ui/list answers, and that takes the opens of the daemon rows inside it. pico/layout calls both actions each time a client subscribes, and subscribes to pico/ui/opens for the subscriber. For each pico/ui/open request after that, the stream puts the root row again with the request's id and call as the open of the Tabs props, and the client's Tabs shows that view. The stream stays open until the subscriber ends it, and fails when pico/ui/opens ends for falling behind. pico/layout adds this action to pico/server's roots, so a client finds it when it initializes.",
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
