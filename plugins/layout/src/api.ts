import * as Schema from "effect/Schema";
import { Action, Plugin } from "@usepico/kernel-api";
import { Fetch, ViewOp } from "@usepico/ui-api";

export const LayoutApi = Plugin.api("pico/layout", {
  actions: {
    root: Action.query({
      description:
        "Stream the root of pico's screen: a Snapshot whose one row, with key root, is a Theme node with the table pico/ui/theme answers, around a Device node that runs pico/layout's Tabs on the views pico/ui/list answers when the client subscribes. After each pico/ui/open request the stream puts the root row again, whose Tabs props list this subscription's 64 most recent requests, oldest first, and Tabs shows each view once; a subscriber that reads slower gets only the latest root row. Requests made while pico/layout subscribes to pico/ui/opens again, after it ended or failed, are lost. pico/layout adds this action to pico/server's roots.",
      stream: true,
      output: ViewOp,
    }),
    device: Action.query({
      description:
        "Answer the source of pico/layout's device code, the module the Device node of pico/layout/root names, when sha256 is its SHA-256; fails for any other.",
      input: Schema.Struct({
        sha256: Fetch.fields.sha256.annotate({
          description: "The SHA-256 of the source, in lowercase hex",
        }),
      }),
      output: Schema.String,
    }),
  },
});
