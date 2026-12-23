import * as Duration from "effect/Duration";
import * as Schema from "effect/Schema";
import { Action, Plugin } from "@usepico/kernel-api";
import { Message } from "./message.ts";
import { ModelRef } from "./model.ts";
import { Reply, ReplyError } from "./reply.ts";
import { Tool } from "./tool.ts";

export { CallPart, callsOf, Part, ReplyPart, textOf, ToolCallId } from "./content.ts";
export { assistantMessage, Message } from "./message.ts";
export { addUsage, ModelError, ModelRef, Usage } from "./model.ts";
export { Reply, ReplyError } from "./reply.ts";
export { Tool, ToolName } from "./tool.ts";

export const ModelsApi = Plugin.api("pico/models", {
  actions: {
    check: Action.query({
      description:
        "Check that pico/models can call a model, without sending a request. Fails, with a message naming why, when pi-catalog lacks the model, pico/models does not support it, or the model does not list the effort.",
      input: Schema.Struct({ model: ModelRef }),
      output: Schema.Struct({
        contextWindow: Schema.NullOr(Schema.Finite).annotate({
          description: "Tokens one request may hold, as pi-catalog lists it; null when it does not",
        }),
      }),
    }),
    reply: Action.command({
      description:
        "Send one request to a model and answer its reply. A model pico/models/check refuses fails the call before any request, with check's message. messages is the conversation so far: user messages, the model's earlier replies with their native, and tool results. cacheKey reaches the provider as its prompt cache key. Answers Error with Transient when a later try may succeed, with after, the milliseconds to wait first when the provider named a wait; Overflow when the messages exceed the model's context window; and Rejected otherwise. It never retries.",
      timeout: Duration.minutes(10),
      input: Schema.Struct({
        model: ModelRef,
        system: Schema.optionalKey(Schema.Array(Schema.String)),
        tools: Schema.optionalKey(Schema.Array(Tool)),
        messages: Schema.Array(Message),
        cacheKey: Schema.optionalKey(Schema.String),
      }),
      output: Schema.Union([Reply, ReplyError]),
    }),
  },
});
