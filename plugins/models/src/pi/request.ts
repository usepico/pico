import * as Base64 from "effect/encoding/Base64";
import type {
  Context as PiContext,
  Message as PiMessage,
  Tool as PiTool,
} from "@oh-my-pi/pi-ai/types";
import { type CatalogModel, catalogModel } from "./catalog.ts";
import type { Part } from "../content.ts";
import type { Message } from "../message.ts";
import type { ModelRef } from "../model.ts";
import { assistantOf } from "./native.ts";
import type { Tool } from "../tool.ts";

export interface ModelRequest {
  readonly system: ReadonlyArray<string>;
  readonly tools: ReadonlyArray<Tool>;
  readonly messages: ReadonlyArray<Message>;
}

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

// A provider may reuse a call id in a later reply, so a result names the latest reply's call with
// its id; the results of one reply's calls that share an id name them in order.
const messagesOf = (target: CatalogModel, messages: ReadonlyArray<Message>): Array<PiMessage> => {
  const names = new Map<string, Array<string>>();
  return messages.map((message) => {
    if (message.role === "user")
      return { role: "user", content: contentOf(message.parts), timestamp: 0 };
    if (message.role === "assistant") {
      const own = new Map<string, Array<string>>();
      for (const part of message.parts)
        if (part.type === "call") own.set(part.id, [...(own.get(part.id) ?? []), part.name]);
      for (const [id, called] of own) names.set(id, called);
      return assistantOf(message, target, ownModel(message.model));
    }
    const called = names.get(message.call);
    return {
      role: "toolResult",
      toolCallId: message.call,
      toolName:
        (called !== undefined && called.length > 1 ? called.shift() : called?.[0]) ?? message.call,
      content: contentOf(message.parts),
      isError: message.failed,
      timestamp: 0,
    };
  });
};

// pi-ai types a tool's parameters as a TypeBox schema; it sends any JSON Schema. A strict tool
// gets its optional fields rewritten to required and nullable for OpenAI, so a call may pass null.
const toolOf = (tool: Tool): PiTool => ({
  name: tool.name,
  description: tool.description,
  parameters: tool.input as PiTool["parameters"],
  strict: false,
});

export const requestOf = (request: ModelRequest, target: CatalogModel): PiContext => ({
  systemPrompt: [...request.system],
  messages: messagesOf(target, request.messages),
  tools: request.tools.map(toolOf),
});
