import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import type {
  Context as PiContext,
  Message as PiMessage,
  Tool as PiTool,
} from "@oh-my-pi/pi-ai/types";
import { markPerCallContextMessage } from "@oh-my-pi/pi-ai/utils/block-symbols";
import { Actions } from "@usepico/kernel-api";
import { ImagesApi } from "@usepico/images/api";
import { type CatalogModel, catalogModel } from "../catalog/catalog.ts";
import type { Message, ModelRef, Part, Tool } from "@usepico/models/api";
import { assistantOf } from "./native.ts";

export interface ModelRequest {
  readonly system: ReadonlyArray<string>;
  readonly tools: ReadonlyArray<Tool>;
  readonly messages: ReadonlyArray<Message>;
  readonly tail: ReadonlyArray<string>;
}

type Content = Exclude<Extract<PiMessage, { readonly role: "user" }>["content"], string>;

const blockOf = (part: Part) =>
  part.type === "text"
    ? Effect.succeed<Content[number]>({ type: "text", text: part.text })
    : Actions.call(ImagesApi.actions.read, { session: part.session, hash: part.hash }).pipe(
        Effect.map(({ mime, data }): Content[number] => ({
          type: "image",
          mimeType: mime,
          data: Base64.encode(data),
        })),
        Effect.catch(({ message }) =>
          Effect.succeed<Content[number]>({ type: "text", text: `[Image not sent: ${message}.]` }),
        ),
      );

const ownModel = ({ provider, model }: ModelRef): CatalogModel | undefined => {
  const found = catalogModel({ provider, model });
  return typeof found === "string" ? undefined : found;
};

// A provider may reuse a call id in a later reply, so a result names the latest reply's call with
// its id; the results of one reply's calls that share an id name them in order.
const messagesOf = (target: CatalogModel, messages: ReadonlyArray<Message>) => {
  const names = new Map<string, Array<string>>();
  return Effect.forEach(messages, (message) => {
    if (message.role === "assistant") {
      const own = new Map<string, Array<string>>();
      for (const part of message.parts)
        if (part.type === "call") own.set(part.id, [...(own.get(part.id) ?? []), part.name]);
      for (const [id, called] of own) names.set(id, called);
      return Effect.succeed<PiMessage>(assistantOf(message, target, ownModel(message.model)));
    }
    const content = Effect.forEach(message.parts, blockOf);
    if (message.role === "user")
      return Effect.map(content, (content): PiMessage => ({ role: "user", content, timestamp: 0 }));
    const called = names.get(message.call);
    const toolName =
      (called !== undefined && called.length > 1 ? called.shift() : called?.[0]) ?? message.call;
    return Effect.map(content, (content): PiMessage => ({
      role: "toolResult",
      toolCallId: message.call,
      toolName,
      content,
      isError: message.failed,
      timestamp: 0,
    }));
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

const tailOf = (tail: ReadonlyArray<string>): ReadonlyArray<PiMessage> => {
  if (tail.length === 0) return [];
  const message: PiMessage = {
    role: "user",
    content: tail.map((text) => ({ type: "text", text })),
    timestamp: 0,
  };
  markPerCallContextMessage(message);
  return [message];
};

export const requestOf = (request: ModelRequest, target: CatalogModel) =>
  Effect.map(messagesOf(target, request.messages), (messages): PiContext => ({
    systemPrompt: [...request.system],
    messages: [...messages, ...tailOf(request.tail)],
    tools: request.tools.map(toolOf),
  }));
