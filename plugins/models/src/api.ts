import * as Duration from "effect/Duration";
import * as Schema from "effect/Schema";
import { Action, Hook, Plugin } from "@usepico/kernel-api";
import { Message } from "./message.ts";
import { ModelRef } from "./model.ts";
import { ListedModel, Provider } from "./provider.ts";
import { Reply, ReplyError } from "./reply.ts";
import { Tool } from "./tool.ts";

export { CallPart, callsOf, Part, ReplyPart, textOf, ToolCallId } from "./content.ts";
export { assistantMessage, Message } from "./message.ts";
export { addUsage, ModelError, ModelRef, Usage } from "./model.ts";
export { Provider } from "./provider.ts";
export { Reply, ReplyError } from "./reply.ts";
export { Tool, ToolName } from "./tool.ts";

export const ModelsApi = Plugin.api("pico/models", {
  actions: {
    check: Action.define({
      description:
        "Check that a plugin that is on provides a model, without sending a request. Fails, with a message naming why, when no plugin registers the provider, or more than one does, when the provider does not list the model, and when the model does not list the effort.",
      timeout: Duration.minutes(1),
      input: Schema.Struct({ model: ModelRef }),
      output: Schema.Struct({
        contextWindow: Schema.NullOr(Schema.Finite).annotate({
          description:
            "Tokens one request may hold, as its provider lists it; null when it does not",
        }),
      }),
    }),
    list: Action.define({
      description:
        "List every model pico/models/check accepts, with the efforts it accepts for each, in the order plugins register the providers. A request to a listed model can still answer Rejected, as when its provider has no credentials or the account may not use the model.",
      timeout: Duration.minutes(1),
      input: Schema.Struct({
        ready: Schema.optionalKey(Schema.Literal(true)).annotate({
          description:
            "List only the models of ready providers: those that have the credential a reply needs, or need none. Leave it out to list every model.",
        }),
      }),
      output: Schema.Array(ListedModel),
    }),
    reply: Action.define({
      description:
        "Send one request to a model and answer its reply. A model pico/models/check refuses fails the call before any request, with check's message. messages is the conversation so far: user messages, the model's earlier replies with their native, and tool results. tail is the current state, for this request only, after messages: later requests reuse messages and not tail. An image part is a reference pico/images/add answered; the request carries the image itself, or a line of text saying why not when pico/images/read fails. cacheKey reaches the provider as its prompt cache key. Answers Error with Transient when a later try may succeed, with after, the milliseconds to wait first when the provider named a wait; Overflow when the messages exceed the model's context window; and Rejected otherwise. Fails with the provider action's message when that action fails. It never retries. A caller that sends the request for a session uses pico/completion/run, which records what the reply used; only pico/loop sends its own requests through this action. Call this, not a provider's own reply action, which leaves the model and its effort unchecked.",
      timeout: Duration.minutes(10),
      input: Schema.Struct({
        model: ModelRef,
        system: Schema.optionalKey(Schema.Array(Schema.String)),
        tools: Schema.optionalKey(Schema.Array(Tool)),
        messages: Schema.Array(Message),
        tail: Schema.optionalKey(Schema.Array(Schema.String)),
        cacheKey: Schema.optionalKey(Schema.String),
      }),
      output: Schema.Union([Reply, ReplyError]),
    }),
  },
  hooks: {
    providers: Hook.define({
      description:
        "Runs for each check, list and reply to collect the providers whose models pico/models lists and calls, so a plugin that is off registers none; the value starts as an empty array. Extend handlers append their own providers, and a provider lists each model once. Register a provider that is not ready too: check and reply treat it like any other, so its reply action can answer what the user must do, and only pico/models/list called with ready leaves it out. reply names the action that answers for a provider's models: declare it with the input and output of pico/models/reply, and send at most one request per call. An image part of its input is a reference: send the bytes pico/images/read answers, or a line of text in its place when that fails, the same on every request. pico/models/reply calls it with the input it got, once the provider lists the model and its effort, and waits up to 10 minutes for it, whatever timeout the action declares. A provider registered more than once is left out of pico/models/list, and none of its reply actions is called. A handler that fails, or runs past its timeout, 10 seconds unless it sets one, adds nothing to that call: list leaves out a model no other handler registers, and a check of it or a reply from it fails. A handler that waits for a slow load sets a longer one.",
      value: Schema.Array(Provider),
      onFailure: "skip",
    }),
  },
});
