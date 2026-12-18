import * as Duration from "effect/Duration";
import * as Schema from "effect/Schema";
import { Action, Plugin } from "@usepico/kernel-api";
import { Message } from "./message.ts";
import { ModelRef } from "./model.ts";
import { Reply, ReplyError } from "./reply.ts";
import { Tool } from "./tool.ts";

export { Part, ReplyPart, ToolCallId } from "./content.ts";
export { Message } from "./message.ts";
export { ModelError, ModelRef, Usage } from "./model.ts";
export { Reply, ReplyError } from "./reply.ts";
export { Tool, ToolName } from "./tool.ts";

export const ModelsApi = Plugin.api("pico/models", {
  actions: {
    check: Action.query({
      description:
        "Check that pico/models can call a model, given as pico/models/reply takes it: provider, model and an optional effort. When pi-catalog's catalog has the model, pico/models supports it, and the model lists the effort, answers contextWindow, the most tokens one request to the model may hold as the catalog lists it, or null when the catalog does not list it; fails otherwise, with a message that names why, such as the efforts the model supports. Sends no request to the provider.",
      input: Schema.Struct({ model: ModelRef }),
      output: Schema.Struct({
        contextWindow: Schema.NullOr(Schema.Finite).annotate({
          description: "The model's context window in tokens, or null when the catalog lacks it",
        }),
      }),
    }),
    reply: Action.command({
      description:
        "Send one request to a model and answer its reply. model is provider, model and an optional effort; a model pico/models/check refuses fails the call before any request, with check's message. system holds the system prompt's parts. tools lists the tools the model may call, each named with 1 to 64 letters, digits, _ or -, starting with a letter or _; the names reach the provider unchanged. messages is the conversation so far: user messages, the model's earlier replies with their native, and tool results. cacheKey, when given, reaches the provider as its prompt cache key. Answers Reply with the model's text, thinking and tool calls, or Error: Transient when a later try may succeed, with after, the milliseconds to wait first, when the provider named a wait; Overflow when the messages exceed the model's context window; Rejected otherwise. After a transient failure no further request is sent; retrying is the caller's job.",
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
