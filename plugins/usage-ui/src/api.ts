import * as Schema from "effect/Schema";
import { FooterView } from "@usepico/conversation-ui/api";
import { Action, Plugin } from "@usepico/kernel-api";
import { ModelRef, Usage } from "@usepico/models/api";
import { Seq, SessionId } from "@usepico/transcript/api";
import { UiPlugin } from "@usepico/ui/client";

export const Found = Schema.TaggedStruct("Found", { model: ModelRef, usage: Usage, since: Usage });
const NotFound = Schema.TaggedStruct("NotFound", {});

export const UsageUiApi = Plugin.api("pico/usage-ui", {
  actions: {
    usage: Action.define({
      description:
        "Answer the model and the token usage of one stored model reply of a session, and the sum of the usage of every stored model reply of that session from the last message a person sent before it, up to and including it. A reply that holds tool calls only counts too; a notice, a failed model reply, a child session, a compaction summary and a title do not start or add to the sum. usage and since are as pico/models stored them with the replies, never priced again: cost is absent from usage when that reply has none, and from since when any reply in the sum has none, because a sum without it would understate. seq is the seq of the reply's entry, which all texts of one reply share. Answers NotFound, reading nothing more, when the session has no model reply with this seq, such as a seq of another kind of entry or a session that does not exist. Reads the session's entries on each call and changes nothing.",
      input: Schema.Struct({ session: SessionId, seq: Seq }),
      output: Schema.Union([Found, NotFound]),
    }),
  },
});

export const usageType = "pico/usage-ui/usage";
export const UsageFooter = FooterView(usageType);

export const UsageUi = UiPlugin.api("pico/usage-ui", { features: [UsageFooter] });
