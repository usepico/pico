import * as Base64 from "effect/encoding/Base64";
import type { Context as PiContext, Message as PiMessage, Tool } from "@oh-my-pi/pi-ai/types";
import type { Context, Message, ModelRef, Part } from "@pico/plugin-api";
import { type CatalogModel, catalogModel } from "./catalog.ts";
import { assistantOf } from "./native.ts";

type Content = Extract<PiMessage, { readonly role: "user" }>["content"];

const contentOf = (parts: ReadonlyArray<Part>): Exclude<Content, string> =>
  parts.map((part) =>
    part.type === "text"
      ? { type: "text", text: part.text }
      : { type: "image", mimeType: part.mime, data: Base64.encode(part.data) },
  );

const ownModel = ({ provider, model }: ModelRef): CatalogModel | undefined => {
  const found = catalogModel({ provider, model });
  return typeof found === "string" ? undefined : found;
};

// A provider may reuse a call id in a later reply, so a result names the latest call before it.
const messagesOf = (target: CatalogModel, messages: ReadonlyArray<Message>): Array<PiMessage> => {
  const actions = new Map<string, string>();
  return messages.map((message) => {
    if (message.role === "user")
      return { role: "user", content: contentOf(message.parts), timestamp: 0 };
    if (message.role === "assistant") {
      for (const part of message.parts) if (part.type === "call") actions.set(part.id, part.action);
      return assistantOf(message, target, ownModel(message.model));
    }
    return {
      role: "toolResult",
      toolCallId: message.call,
      toolName: actions.get(message.call) ?? message.call,
      content: contentOf(message.parts),
      isError: message.failed,
      timestamp: 0,
    };
  });
};

// pi-ai types a tool's parameters as a TypeBox schema; it sends any JSON Schema.
const toolOf = (action: Context["actions"][number]): Tool => ({
  name: action.name,
  description: action.description,
  parameters: action.input as Tool["parameters"],
});

export const requestOf = (
  context: Pick<Context, "system" | "actions" | "messages">,
  target: CatalogModel,
): PiContext => ({
  systemPrompt: context.system.map((part) => part.text),
  messages: messagesOf(target, context.messages),
  tools: context.actions.filter((action) => action.expose === "eager").map(toolOf),
});
