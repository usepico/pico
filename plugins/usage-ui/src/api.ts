import * as Schema from "effect/Schema";
import { FooterView } from "@usepico/conversation-ui/api";
import { Action, Plugin } from "@usepico/kernel-api";
import { ModelRef, Usage } from "@usepico/models/api";
import { Seq, SessionId } from "@usepico/transcript/api";
import { UiPlugin } from "@usepico/ui/client";

export const Found = Schema.TaggedStruct("Found", {
  model: ModelRef,
  usage: Usage,
  requests: Schema.Int,
  modelMs: Schema.optionalKey(Schema.Finite),
});
const NotFound = Schema.TaggedStruct("NotFound", {});

export const UsageUiApi = Plugin.api("pico/usage-ui", {
  actions: {
    usage: Action.define({
      description:
        "Answer what the Usage panel under one stored model reply of a session shows: the sum over every stored model reply of that session from the last message a person sent before it, up to and including it, tool-only replies too. A notice, a failed model reply, a child session, a compaction summary and a title are not in the sum and do not start one. model is the model of the reply at seq. usage is the sum of the replies' usage as pico/models stored it, never priced again: cost is absent when any reply in the sum has none, because a sum without it would understate. requests is the number of replies in the sum. modelMs is the time the replies took in milliseconds, each from the model request's start to the reply's storing, tool time between replies left out; it is absent when any reply in the sum has no start time. seq is the seq of the reply's entry, which all texts of one reply share. Answers NotFound, reading nothing more, when the session has no model reply with this seq, such as a seq of another kind of entry or a session that does not exist. Reads the session's entries on each call and changes nothing.",
      input: Schema.Struct({ session: SessionId, seq: Seq }),
      output: Schema.Union([Found, NotFound]),
    }),
  },
});

export const usageType = "pico/usage-ui/usage";
export const UsageFooter = FooterView(usageType);

export const UsageUi = UiPlugin.api("pico/usage-ui", {
  features: [UsageFooter],
});
