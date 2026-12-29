// Fixtures the pico/pi-providers provider tests share.
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { type Message, type ModelRef, type Tool, ToolCallId, ToolName } from "@usepico/models/api";
import type { Block } from "@usepico/pi-providers/testing";
import { fakeModel, status } from "./fake-model.ts";
import {
  authFile,
  copilotKey,
  type ReplyOutput,
  request,
  startModels,
  tempDir,
  user,
} from "./models.ts";

export const started = Effect.gen(function* () {
  const fake = yield* fakeModel;
  const dir = yield* tempDir;
  const file = yield* authFile(dir, { "github-copilot": copilotKey });
  const models = yield* startModels({ authFile: file }, { fakeUrl: fake.url });
  return { fake, models };
});

export const signedCall: ReadonlyArray<Block> = [
  { type: "thinking", text: "plan", signature: "sig-1" },
  { type: "text", text: "Echoing." },
  { type: "call", id: "call_1", name: "test_echo", input: { value: 1 } },
];

export const tools: ReadonlyArray<Tool> = [
  { name: ToolName.make("test_echo"), description: "Answer the input.", input: { type: "object" } },
  { name: ToolName.make("test_later"), description: "Not called here.", input: { type: "object" } },
];

export const reply1 = (result: ReplyOutput) => {
  if (result._tag !== "Reply") throw new Error(`expected a reply, got ${JSON.stringify(result)}`);
  return result;
};

export const sent = (body: unknown): unknown => {
  if (typeof body !== "object" || body === null) return undefined;
  return "messages" in body ? body.messages : "input" in body ? body.input : undefined;
};

export const toolNames = (body: unknown): unknown =>
  typeof body === "object" && body !== null && "tools" in body && Array.isArray(body.tools)
    ? body.tools.map((tool: { readonly name: string }) => tool.name)
    : undefined;

// The first reply, its call's result, and the turn after them, as core's Context holds them.
export const afterCall = (ref: ModelRef, first: ReplyOutput, edit = (m: Message) => m) => {
  const { content, native } = reply1(first);
  const assistant: Message = {
    role: "assistant",
    model: ref,
    parts: content,
    ...(native === undefined ? {} : { native }),
  };
  const result: Message = {
    role: "result",
    call: ToolCallId.make("call_1"),
    failed: false,
    parts: [{ type: "text", text: "1" }],
  };
  return [user("Echo 1."), edit(assistant), result];
};

export const ollama: ModelRef = { provider: "ollama-cloud", model: "beam" };

export const shared = (name: string) =>
  ({ type: "call", id: ToolCallId.make("call_0"), name: ToolName.make(name), input: {} }) as const;

export const sharedResult = (text: string): Message => ({
  role: "result",
  call: ToolCallId.make("call_0"),
  failed: false,
  parts: [{ type: "text", text }],
});

const toolResultNames = (body: unknown) =>
  Schema.decodeUnknownSync(
    Schema.Array(
      Schema.Struct({ role: Schema.String, tool_name: Schema.optionalKey(Schema.String) }),
    ),
  )(sent(body))
    .filter(({ role }) => role === "tool")
    .map(({ tool_name }) => tool_name);

// Ollama's request names the tool of each result, which Anthropic's and OpenAI's do not.
export const resultNames = (messages: ReadonlyArray<Message>) =>
  Effect.gen(function* () {
    const fake = yield* fakeModel;
    const file = yield* authFile(yield* tempDir, {
      "github-copilot": copilotKey,
      "ollama-cloud": "ollama-key-1",
    });
    const models = yield* startModels({ authFile: file }, { fakeUrl: fake.url });
    fake.answer([status(400, {}, '{"error":"stop here"}')]);
    yield* models.reply(request(ollama, [user("Go."), ...messages]));
    return toolResultNames(fake.seen[0]?.body);
  });
