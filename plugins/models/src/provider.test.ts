import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import {
  ActionName,
  CallId,
  type Message,
  type ModelRef,
  type ProviderResult,
  Seq,
} from "@pico/plugin-api";
import {
  anthropicEvents,
  type Block,
  fakeModel,
  refusesEncryptedReasoning,
  reply,
  stream,
} from "../test/fake-model.ts";
import {
  authFile,
  contextOf,
  copilotKey,
  startModels,
  tempDir,
  userText,
} from "../test/plugin-host.ts";

const opusRef: ModelRef = { provider: "github-copilot", model: "claude-opus-5.5", effort: "high" };
const lunaRef: ModelRef = { provider: "github-copilot", model: "gpt-6-luna" };
const sonnetRef: ModelRef = { provider: "github-copilot", model: "claude-sonnet-5.5" };

const started = Effect.gen(function* () {
  const fake = yield* fakeModel;
  const dir = yield* tempDir;
  const file = yield* authFile(dir, { "github-copilot": copilotKey });
  const models = yield* startModels(
    { authFile: file, roles: { main: "github-copilot/claude-opus-5.5#high" } },
    { fakeUrl: fake.url },
  );
  return { fake, models };
});

const signedCall: ReadonlyArray<Block> = [
  { type: "thinking", text: "plan", signature: "sig-1" },
  { type: "text", text: "Echoing." },
  { type: "call", id: "call_1", name: "test_echo", input: { value: 1 } },
];

const actions = [
  {
    name: ActionName.make("test_echo"),
    description: "Answer the input.",
    input: { type: "object" },
    expose: "eager",
  },
  {
    name: ActionName.make("test_later"),
    description: "Found through action discovery.",
    input: { type: "object" },
    expose: "deferred",
  },
] as const;

const textOf = (body: unknown) => JSON.stringify(body);

const reply1 = (result: ProviderResult) => {
  if (result._tag !== "Reply") throw new Error(`expected a reply, got ${JSON.stringify(result)}`);
  return result;
};

const sent = (body: unknown): unknown => {
  if (typeof body !== "object" || body === null) return undefined;
  return "messages" in body ? body.messages : "input" in body ? body.input : undefined;
};

const toolNames = (body: unknown): unknown =>
  typeof body === "object" && body !== null && "tools" in body && Array.isArray(body.tools)
    ? body.tools.map((tool: { readonly name: string }) => tool.name)
    : undefined;

// The first reply, its call's result, and the turn after them, as core's Context holds them.
const afterCall = (ref: ModelRef, first: ProviderResult, edit = (m: Message) => m) => {
  const { content, native } = reply1(first);
  const assistant: Message = {
    role: "assistant",
    seq: Seq.make(3),
    model: ref,
    parts: content,
    ...(native === undefined ? {} : { native }),
  };
  const result: Message = {
    role: "result",
    seq: Seq.make(4),
    call: CallId.make("call_1"),
    failed: false,
    parts: [{ type: "text", text: "1" }],
  };
  return [userText(1, "Echo 1."), edit(assistant), result];
};

describe("the pico/models provider", () => {
  it.effect.each([
    ["anthropic-messages", opusRef, "/v1/messages", 3],
    ["openai-responses", lunaRef, "/responses", 0],
  ] as const)(
    "answers a %s reply with its parts, the 4 usage numbers and native, offering only eager actions",
    ([, ref, path, cacheWrite]) =>
      Effect.gen(function* () {
        const { fake, models } = yield* started;
        fake.answer([reply(signedCall, { input: 12, output: 7, cacheRead: 100, cacheWrite: 3 })]);
        const result = reply1(
          yield* models.call(contextOf(ref, [userText(1, "Echo 1.")], actions)),
        );
        expect(result).toMatchObject({
          content: [
            { type: "thinking", text: "plan" },
            { type: "text", text: "Echoing." },
            { type: "call", action: "test_echo", input: { value: 1 } },
          ],
          stop: "end",
          usage: { input: 12, output: 7, cacheRead: 100, cacheWrite },
        });
        expect(result.native).toBeDefined();
        expect(fake.seen.map((seen) => [seen.path, toolNames(seen.body)])).toEqual([
          [path, ["test_echo"]],
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect("answers a reply the output limit cut with stop length", () =>
    Effect.gen(function* () {
      const { fake, models } = yield* started;
      fake.answer([
        () =>
          stream(
            anthropicEvents([{ type: "text", text: "Cut" }]).replace('"end_turn"', '"max_tokens"'),
          ),
      ]);
      expect(yield* models.call(contextOf(opusRef, [userText(1, "Hi.")]))).toMatchObject({
        _tag: "Reply",
        stop: "length",
      });
    }).pipe(Effect.scoped),
  );

  it.effect("replays a reply to the model that wrote it with its signed thinking", () =>
    Effect.gen(function* () {
      const { fake, models } = yield* started;
      fake.answer([reply(signedCall), reply([{ type: "text", text: "Done." }])]);
      const first = yield* models.call(contextOf(opusRef, [userText(1, "Echo 1.")]));
      expect(yield* models.call(contextOf(opusRef, afterCall(opusRef, first)))).toMatchObject({
        _tag: "Reply",
      });
      expect(sent(fake.seen[1]?.body)).toMatchObject([
        { role: "user", content: [{ type: "text", text: "Echo 1." }] },
        {
          role: "assistant",
          content: [
            { type: "thinking", thinking: "plan", signature: "sig-1" },
            { type: "text", text: "Echoing." },
            { type: "tool_use", id: "call_1", name: "test_echo", input: { value: 1 } },
          ],
        },
        { role: "user", content: [{ type: "tool_result", tool_use_id: "call_1" }] },
      ]);

      fake.answer([reply(signedCall), reply([{ type: "text", text: "Done." }])]);
      const luna = yield* models.call(contextOf(lunaRef, [userText(1, "Echo 1.")]));
      yield* models.call(contextOf(lunaRef, afterCall(lunaRef, luna)));
      expect(sent(fake.seen[3]?.body)).toMatchObject([
        { role: "developer" },
        { role: "user" },
        { type: "reasoning", encrypted_content: "sig-1" },
        { type: "message", content: [{ type: "output_text", text: "Echoing." }] },
        { type: "function_call", call_id: "call_1", name: "test_echo" },
        { type: "function_call_output", call_id: "call_1", output: "1" },
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "sends a request again without the encrypted reasoning the provider refused to replay",
    () =>
      Effect.gen(function* () {
        const { fake, models } = yield* started;
        fake.answer([
          reply(signedCall),
          refusesEncryptedReasoning,
          reply([{ type: "text", text: "Done." }]),
        ]);
        const first = yield* models.call(contextOf(lunaRef, [userText(1, "Echo 1.")]));
        expect(yield* models.call(contextOf(lunaRef, afterCall(lunaRef, first)))).toMatchObject({
          _tag: "Reply",
          content: [{ type: "text", text: "Done." }],
        });
        expect(
          fake.seen.map(({ body }) => textOf(body).includes('"encrypted_content":"sig-1"')),
        ).toEqual([false, true, false]);
      }).pipe(Effect.scoped),
  );

  it.effect("replays a reply a plugin edited, or another model wrote, without its signatures", () =>
    Effect.gen(function* () {
      const { fake, models } = yield* started;
      fake.answer([reply(signedCall), reply([{ type: "text", text: "Done." }])]);
      const first = yield* models.call(contextOf(opusRef, [userText(1, "Echo 1.")]));
      const withoutThinking = (message: Message) =>
        message.role === "assistant"
          ? { ...message, parts: message.parts.filter((part) => part.type !== "thinking") }
          : message;
      yield* models.call(contextOf(opusRef, afterCall(opusRef, first, withoutThinking)));
      yield* models.call(contextOf(lunaRef, afterCall(opusRef, first)));
      yield* models.call(contextOf(sonnetRef, afterCall(opusRef, first)));
      expect(sent(fake.seen[1]?.body)).toMatchObject([
        { role: "user" },
        {
          role: "assistant",
          content: [
            { type: "text", text: "Echoing." },
            { type: "tool_use", id: "call_1" },
          ],
        },
        { role: "user" },
      ]);
      for (const other of [fake.seen[2]?.body, fake.seen[3]?.body]) {
        expect(textOf(other)).not.toContain("sig-1");
        expect(textOf(other)).toContain("plan");
      }
    }).pipe(Effect.scoped),
  );

  it.effect("refuses a session's model that left the catalog without a request", () =>
    Effect.gen(function* () {
      const { fake, models } = yield* started;
      const retired = { provider: "github-copilot", model: "claude-retired-1" };
      expect(yield* models.call(contextOf(retired, [userText(1, "Hi.")]))).toEqual({
        _tag: "Error",
        error: {
          _tag: "Rejected",
          message:
            "the model catalog has no github-copilot/claude-retired-1; choose another model for this session with models_select",
        },
      });
      expect(fake.seen).toEqual([]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "registers each catalog provider that has a model pi-ai can serve, and leaves the rest free",
    () =>
      Effect.gen(function* () {
        const { models } = yield* started;
        expect(models.providers.size).toBe(77);
        for (const name of ["github-copilot", "anthropic", "openai-codex", "amazon-bedrock"])
          expect(models.providers.has(name)).toBe(true);
        for (const name of ["cursor", "antigravity-cli", "gitlab-duo-agent", "web", "local"])
          expect(models.providers.has(name)).toBe(false);
      }).pipe(Effect.scoped),
  );

  it.effect.each([
    [
      "a block that lacks the fields pi-ai reads",
      { stopReason: "toolUse", content: [{ type: "toolCall", id: "call_1", name: "test_echo" }] },
    ],
    [
      "a block a later pi-ai no longer writes",
      { stopReason: "toolUse", content: [{ type: "thoughtTrace", trace: "x" }] },
    ],
    ["not an object", "sig-1"],
  ] as const)("replays a reply whose native holds %s from its parts alone", ([, native]) =>
    Effect.gen(function* () {
      const { fake, models } = yield* started;
      fake.answer([reply(signedCall), reply([{ type: "text", text: "Done." }])]);
      const first = yield* models.call(contextOf(opusRef, [userText(1, "Echo 1.")]));
      const broken = (message: Message) =>
        message.role === "assistant" ? { ...message, native } : message;
      expect(
        yield* models.call(contextOf(opusRef, afterCall(opusRef, first, broken))),
      ).toMatchObject({
        _tag: "Reply",
      });
      expect(sent(fake.seen[1]?.body)).toMatchObject([
        { role: "user" },
        {
          role: "assistant",
          content: [
            { type: "text", text: "Echoing." },
            { type: "tool_use", id: "call_1", name: "test_echo", input: { value: 1 } },
          ],
        },
        { role: "user" },
      ]);
      expect(textOf(fake.seen[1]?.body)).not.toContain("sig-1");
    }).pipe(Effect.scoped),
  );

  it.effect.each([
    ["anthropic-messages", opusRef],
    ["openai-responses", lunaRef],
  ] as const)(
    "%s: keeps the key it sent out of a failure that echoes it, and drops pi-ai's local file lines",
    ([, ref]) =>
      Effect.gen(function* () {
        const { fake, models } = yield* started;
        const echo = (code: number) => (request: Request) =>
          new Response(
            JSON.stringify({
              error: {
                type: "invalid_request_error",
                message: `refused ${request.headers.get("authorization") ?? request.headers.get("x-api-key")}`,
              },
            }),
            { status: code, headers: { "content-type": "application/json" } },
          );
        for (const code of [400, 503]) {
          fake.answer([echo(code)]);
          const result = yield* models.call(contextOf(ref, [userText(1, "Hi.")]));
          expect(result._tag === "Error" && result.error.message).toContain("***");
          expect(textOf(result)).not.toContain("tid=fake");
          expect(textOf(result)).not.toContain("raw-http-request");
        }
      }).pipe(Effect.scoped),
  );
});
