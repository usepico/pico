import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { AssistantMessage } from "@oh-my-pi/pi-ai/types";
import { CallId, type CallPart, type Message, ActionName } from "@pico/plugin-api";
import type { CatalogModel } from "./catalog.ts";

type Block = AssistantMessage["content"][number];
type ReplyParts = Extract<Message, { readonly role: "assistant" }>["parts"];
type Assistant = Extract<Message, { readonly role: "assistant" }>;

const toolInput = Schema.decodeUnknownSync(Schema.Json);
const jsonOf = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json));

export const partsOf = (content: ReadonlyArray<Block>): ReplyParts =>
  content.flatMap((block): ReplyParts => {
    if (block.type === "text") return block.text === "" ? [] : [{ type: "text", text: block.text }];
    if (block.type === "thinking")
      return block.thinking === "" ? [] : [{ type: "thinking", text: block.thinking }];
    if (block.type !== "toolCall") return [];
    const call: CallPart = {
      type: "call",
      id: CallId.make(block.id),
      action: ActionName.make(block.name),
      input: toolInput(block.arguments),
    };
    return [call];
  });

const Native = Schema.Struct({
  stopReason: Schema.Literals(["stop", "length", "toolUse"]),
  content: Schema.Array(
    Schema.StructWithRest(Schema.Struct({ type: Schema.String }), [
      Schema.Record(Schema.String, Schema.Json),
    ]),
  ),
  providerPayload: Schema.optionalKey(Schema.Json),
  requestControls: Schema.optionalKey(Schema.Json),
});
type Native = typeof Native.Type;

const decodeNative = Schema.decodeUnknownOption(Native);

// A JSON round trip drops the undefined fields and symbol keys pi-ai leaves on its blocks.
export const nativeOf = (message: AssistantMessage): Schema.Json =>
  jsonOf(
    JSON.stringify({
      stopReason: message.stopReason,
      content: message.content,
      providerPayload: message.providerPayload,
      requestControls: message.requestControls,
    }),
  );

const plainBlock = (part: ReplyParts[number]): Block =>
  part.type === "text"
    ? { type: "text", text: part.text }
    : part.type === "thinking"
      ? { type: "thinking", thinking: part.text }
      : {
          type: "toolCall",
          id: part.id,
          name: part.action,
          arguments: toolArguments(part.input),
        };

const toolArguments = (input: Schema.Json): Record<string, unknown> =>
  typeof input === "object" && input !== null && !Array.isArray(input)
    ? Object.fromEntries(Object.entries(input))
    : {};

type Restored = Pick<
  AssistantMessage,
  "stopReason" | "content" | "providerPayload" | "requestControls"
>;

// A native is what pi-ai returned, read back from pico.db; pi-ai's types are not schemas, so the
// decoded fields are taken as pi-ai's.
const restored = (native: Native): Restored => {
  const { stopReason, content, providerPayload, requestControls } = native;
  return { stopReason, content, providerPayload, requestControls } as unknown as Restored;
};

const sameBlock = (part: ReplyParts[number], block: Block): boolean =>
  part.type === "text"
    ? block.type === "text" && block.text === part.text
    : part.type === "thinking"
      ? block.type === "thinking" && block.thinking === part.text
      : block.type === "toolCall" &&
        block.id === part.id &&
        block.name === part.action &&
        Equal.equals(toolInput(block.arguments), part.input);

const edited = (parts: ReplyParts, blocks: ReadonlyArray<Block>): Array<Block> => {
  const unused = [...blocks];
  return parts.map((part) => {
    const at = unused.findIndex((block) => sameBlock(part, block));
    if (at === -1) return plainBlock(part);
    const [block] = unused.splice(at, 1);
    return block ?? plainBlock(part);
  });
};

const usage = {
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 0,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

export const assistantOf = (
  message: Assistant,
  target: CatalogModel,
  own: CatalogModel | undefined,
): AssistantMessage => {
  const plain: AssistantMessage = {
    role: "assistant",
    content: message.parts.map(plainBlock),
    api: own?.api ?? target.api,
    provider: message.model.provider,
    model: message.model.model,
    usage,
    stopReason: message.parts.some((part) => part.type === "call") ? "toolUse" : "stop",
    timestamp: 0,
  };
  const sameModel = message.model.provider === target.provider && message.model.model === target.id;
  const native = sameModel ? decodeNative(message.native) : Option.none();
  if (Option.isNone(native)) return plain;
  const signed = restored(native.value);
  return Equal.equals(partsOf(signed.content), message.parts)
    ? { ...plain, ...signed }
    : { ...plain, content: edited(message.parts, signed.content) };
};
