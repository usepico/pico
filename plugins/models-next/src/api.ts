import * as Duration from "effect/Duration";
import * as Schema from "effect/Schema";
import { Action, Plugin } from "@pico/kernel-api";
import { Message } from "./message.ts";
import { CatalogModelRef } from "./model-name.ts";
import { Reply, ReplyError } from "./reply.ts";
import { Tool } from "./tool.ts";

export { Part, ReplyPart, ToolCallId } from "./content.ts";
export { Message } from "./message.ts";
export { ModelError, ModelRef, Usage } from "./model.ts";
export { CatalogModelName, CatalogModelRef } from "./model-name.ts";
export { Reply, ReplyError } from "./reply.ts";
export { Tool, ToolName } from "./tool.ts";

export const ModelsApi = Plugin.api("pico/models", {
  actions: {
    reply: Action.command({
      description:
        "Send one request to a model and answer its reply. model is a model of pi-catalog's catalog: provider, model and an optional effort; a model the catalog lacks, or one pico/models does not support, is invalid input. system holds the system prompt's parts. tools lists the tools the model may call, each named with 1 to 64 letters, digits, _ or -, starting with a letter or _; the names reach the provider unchanged. messages is the conversation so far: user messages, the model's earlier replies with their native, and tool results. cacheKey, when given, reaches the provider as its prompt cache key. Answers Reply with the model's text, thinking and tool calls, or Error: Transient when a later try may succeed, with after, the milliseconds to wait first, when the provider named a wait; Overflow when the messages exceed the model's context window; Rejected otherwise. After a transient failure no further request is sent; retrying is the caller's job.",
      timeout: Duration.minutes(10),
      input: Schema.Struct({
        model: CatalogModelRef,
        system: Schema.optionalKey(Schema.Array(Schema.String)),
        tools: Schema.optionalKey(Schema.Array(Tool)),
        messages: Schema.Array(Message),
        cacheKey: Schema.optionalKey(Schema.String),
      }),
      output: Schema.Union([Reply, ReplyError]),
    }),
  },
});
