import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { AssistantMessage } from "@oh-my-pi/pi-ai/types";
import {
  type Message,
  type ModelRef,
  type Reply,
  type ReplyPart,
  ToolCallId,
  ToolName,
} from "@usepico/models/api";
import type { CatalogModel } from "../catalog/catalog.ts";

type Block = AssistantMessage["content"][number];
type ReplyParts = Extract<Message, { readonly role: "assistant" }>["parts"];
type Assistant = Extract<Message, { readonly role: "assistant" }>;

const toolInput = Schema.decodeUnknownSync(Schema.Json);
const jsonOf = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json));
const isToolName = Schema.is(ToolName);
const isToolCallId = Schema.is(ToolCallId);

// A provider may answer a call no tool can be named, or one without an id, which no caller could
// run or answer; the reply then is the problem it names.
export const partsOf = (content: ReadonlyArray<Block>): ReplyParts | string => {
  const parts: Array<ReplyPart> = [];
  for (const block of content) {
    if (block.type === "text" && block.text !== "") parts.push({ type: "text", text: block.text });
    if (block.type === "thinking" && block.thinking !== "")
      parts.push({ type: "thinking", text: block.thinking });
    if (block.type !== "toolCall") continue;
    if (!isToolName(block.name))
      return `the model called a tool named ${JSON.stringify(block.name)}, which is not a tool name of 1 to 64 letters, digits, _ or -, starting with a letter or _`;
    if (!isToolCallId(block.id)) return `the model called ${block.name} without a call id`;
    parts.push({ type: "call", id: block.id, name: block.name, input: toolInput(block.arguments) });
  }
  return parts;
};

const block = <Fields extends Schema.Struct.Fields>(fields: Fields) =>
  Schema.StructWithRest(Schema.Struct(fields), [Schema.Record(Schema.String, Schema.Json)]);

const signature = Schema.optionalKey(Schema.String);

// What pi-ai needs of each block it replays; a native that fails here was written by another
// pi-ai, or holds a call partsOf refuses, and the reply replays from its parts alone.
const NativeBlock = Schema.Union([
  block({ type: Schema.Literal("text"), text: Schema.String, textSignature: signature }),
  block({
    type: Schema.Literal("thinking"),
    thinking: Schema.String,
    thinkingSignature: signature,
  }),
  block({ type: Schema.Literal("redactedThinking"), data: Schema.String }),
  block({
    type: Schema.Literal("toolCall"),
    id: ToolCallId,
    name: ToolName,
    arguments: Schema.Json,
    thoughtSignature: signature,
  }),
  block({ type: Schema.Literal("image"), data: Schema.String, mimeType: Schema.String }),
  block({
    type: Schema.Literal("fallback"),
    from: Schema.Struct({ model: Schema.String }),
    to: Schema.Struct({ model: Schema.String }),
  }),
  block({
    type: Schema.Literal("anthropicServerTool"),
    block: Schema.StructWithRest(Schema.Struct({ type: Schema.String }), [
      Schema.Record(Schema.String, Schema.Json),
    ]),
  }),
]);

const Native = Schema.Struct({
  stopReason: Schema.Literals(["stop", "length", "toolUse"]),
  content: Schema.Array(NativeBlock),
  providerPayload: Schema.optionalKey(Schema.Json),
  requestControls: Schema.optionalKey(Schema.Json),
});
type Native = typeof Native.Type;

const decodeNative = Schema.decodeUnknownOption(Native);

// A JSON round trip drops the undefined fields and symbol keys pi-ai leaves on its blocks.
const nativeOf = (message: AssistantMessage): Schema.Json =>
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
          name: part.name,
          arguments: toolArguments(part.input),
        };

// pi-ai types a call's arguments as an object, yet keeps whatever JSON the provider sent there
// (utils/tool-call-arguments.ts); the provider judges an input that is not an object.
const toolArguments = (input: Schema.Json) => input as Record<string, unknown>;

type Restored = Pick<
  AssistantMessage,
  "stopReason" | "content" | "providerPayload" | "requestControls"
>;

// pi-ai's types are not schemas; Native checks the fields each block needs and keeps the rest as
// pi-ai wrote them.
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
        block.name === part.name &&
        Equal.equals(toolInput(block.arguments), part.input);

const givesPart = (block: Block): boolean =>
  block.type === "toolCall" ||
  (block.type === "text" && block.text !== "") ||
  (block.type === "thinking" && block.thinking !== "");

const partType = (block: Block) =>
  block.type === "toolCall" ? "call" : block.type === "thinking" ? "thinking" : "text";

// The blocks that give no part, such as signed reasoning with no text, stay where they were when
// each part has a block of its own type in its place; else the message holds the parts alone.
const edited = (parts: ReplyParts, blocks: ReadonlyArray<Block>): Array<Block> => {
  const slots = blocks.filter(givesPart);
  if (
    slots.length === parts.length &&
    slots.every((slot, at) => partType(slot) === parts[at]?.type)
  ) {
    let at = 0;
    return blocks.map((block) => {
      if (!givesPart(block)) return block;
      const part = parts[at++];
      return part === undefined || sameBlock(part, block) ? block : plainBlock(part);
    });
  }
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

const costOf = (message: AssistantMessage): { readonly cost?: number } => {
  const { total } = message.usage.cost;
  return Number.isFinite(total) && total > 0 ? { cost: total } : {};
};

export const replyOf = (
  model: ModelRef,
  message: AssistantMessage,
  content: ReadonlyArray<ReplyPart>,
): Reply => ({
  _tag: "Reply",
  model,
  content,
  stop: message.stopReason === "length" ? "length" : "end",
  usage: {
    input: message.usage.input,
    output: message.usage.output,
    cacheRead: message.usage.cacheRead,
    cacheWrite: message.usage.cacheWrite,
    ...costOf(message),
  },
  native: nativeOf(message),
});
