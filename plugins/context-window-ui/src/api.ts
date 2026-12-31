import * as Schema from "effect/Schema";
import { ItemView } from "@usepico/composer-ui/api";
import { Action, Plugin } from "@usepico/kernel-api";
import { SessionId } from "@usepico/transcript/api";
import { UiPlugin } from "@usepico/ui/client";

export const ContextWindowUiApi = Plugin.api("pico/context-window-ui", {
  actions: {
    cost: Action.define({
      description:
        "Answer the estimated cost in US dollars of the model requests of one session that got a reply: every stored model reply of the session, and every stored completion with a usage, such as a compaction summary, a title or an aside, each at the cost pico/models stored with it and never priced again. Replies rewound since are in the sum; a failed request and a child session are not. Answers null, not 0, when any of these has no stored cost, because the sum would understate, and when the session has no such request, a session that does not exist included. Reads the session's entries on each call and changes nothing, so a request that ended before the call is in the answer. To sum across sessions, use pico/stats/report.",
      input: Schema.Struct({ session: SessionId }),
      output: Schema.NullOr(Schema.Finite),
    }),
  },
});

export const meterType = "pico/context-window-ui/meter";
export const Meter = ItemView(meterType);

export const warningToken = "pico-context-window-ui-warning";

export const ContextWindowUi = UiPlugin.api("pico/context-window-ui", { features: [Meter] });
