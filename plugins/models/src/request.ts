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

const actionOf = (messages: ReadonlyArray<Message>, call: string): string => {
  for (const message of messages)
    if (message.role === "assistant")
      for (const part of message.parts)
        if (part.type === "call" && part.id === call) return part.action;
  return call;
};

const ownModel = ({ provider, model }: ModelRef): CatalogModel | undefined => {
  const found = catalogModel({ provider, model });
  return typeof found === "string" ? undefined : found;
};

const messageOf =
  (target: CatalogModel, messages: ReadonlyArray<Message>) =>
  (message: Message): PiMessage => {
    if (message.role === "user")
      return { role: "user", content: contentOf(message.parts), timestamp: 0 };
    if (message.role === "assistant") return assistantOf(message, target, ownModel(message.model));
    return {
      role: "toolResult",
      toolCallId: message.call,
      toolName: actionOf(messages, message.call),
      content: contentOf(message.parts),
      isError: message.failed,
      timestamp: 0,
    };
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
  messages: context.messages.map(messageOf(target, context.messages)),
  tools: context.actions.filter((action) => action.expose === "eager").map(toolOf),
});
