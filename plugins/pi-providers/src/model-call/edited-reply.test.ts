import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { type Message, type ModelRef, ToolCallId, ToolName } from "@usepico/models/api";
import { reply } from "../../test/fake-model.ts";
import { request, user } from "../../test/models.ts";
import { afterCall, sent, signedCall, started, tools } from "../../test/provider.ts";

const opusRef: ModelRef = { provider: "github-copilot", model: "claude-opus-5.5", effort: "high" };
const lunaRef: ModelRef = { provider: "github-copilot", model: "gpt-6-luna" };

describe("a reply a plugin changed the text of", () => {
  const lyon = (message: Message) =>
    message.role === "assistant"
      ? {
          ...message,
          parts: message.parts.map((part) =>
            part.type === "text" ? { ...part, text: "Lyon." } : part,
          ),
        }
      : message;

  it.effect.each([
    [
      "signed thinking with no text",
      opusRef,
      [
        { role: "user", content: [{ type: "text", text: "Echo 1." }] },
        {
          role: "assistant",
          content: [
            { type: "thinking", thinking: "", signature: "sig-1" },
            { type: "text", text: "Lyon." },
            { type: "tool_use", id: "call_1", name: "test_echo", input: { value: 1 } },
          ],
        },
        { role: "user", content: [{ type: "tool_result", tool_use_id: "call_1" }] },
      ],
    ],
    [
      "signed reasoning with no summary",
      lunaRef,
      [
        { role: "developer" },
        { role: "user" },
        { type: "reasoning", summary: [], encrypted_content: "sig-1" },
        { type: "message", content: [{ type: "output_text", text: "Lyon." }] },
        { type: "function_call", call_id: "call_1", name: "test_echo" },
        { type: "function_call_output", call_id: "call_1", output: "1" },
      ],
    ],
  ] as const)(
    "replays %s, which has no part, in its place when a plugin changes the text of the reply",
    ([, ref, body]) =>
      Effect.gen(function* () {
        const { fake, models } = yield* started;
        const hidden = { type: "thinking", text: "", signature: "sig-1" } as const;
        fake.answer([reply([hidden, ...signedCall.slice(1)]), reply([])]);
        const first = yield* models.reply(request(ref, [user("Echo 1.")], tools));
        yield* models.reply(request(ref, afterCall(ref, first, lyon), tools));
        expect(sent(fake.seen[1]?.body)).toMatchObject(body);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "replays a reply whose parts a plugin moved as the parts alone, each with its own block",
    () =>
      Effect.gen(function* () {
        const { fake, models } = yield* started;
        const hidden = { type: "thinking", text: "", signature: "sig-0" } as const;
        fake.answer([reply([hidden, ...signedCall]), reply([])]);
        const first = yield* models.reply(request(opusRef, [user("Echo 1.")], tools));
        const swapped = (message: Message) =>
          message.role === "assistant"
            ? {
                ...message,
                parts: [...message.parts.slice(0, 2).reverse(), ...message.parts.slice(2)],
              }
            : message;
        yield* models.reply(request(opusRef, afterCall(opusRef, first, swapped), tools));
        expect(sent(fake.seen[1]?.body)).toMatchObject([
          { role: "user" },
          {
            role: "assistant",
            content: [
              { type: "text", text: "Echoing." },
              { type: "thinking", thinking: "plan", signature: "sig-1" },
              { type: "tool_use", id: "call_1" },
            ],
          },
          { role: "user" },
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "replays two signed thinking parts a plugin swapped in their new order, each signed",
    () =>
      Effect.gen(function* () {
        const { fake, models } = yield* started;
        fake.answer([
          reply([
            { type: "thinking", text: "one", signature: "sig-1" },
            { type: "thinking", text: "two", signature: "sig-2" },
            ...signedCall.slice(1),
          ]),
          reply([]),
        ]);
        const first = yield* models.reply(request(opusRef, [user("Echo 1.")], tools));
        const swapped = (message: Message) =>
          message.role === "assistant"
            ? {
                ...message,
                parts: [message.parts[1], message.parts[0], ...message.parts.slice(2)].flatMap(
                  (part) => (part === undefined ? [] : [part]),
                ),
              }
            : message;
        yield* models.reply(request(opusRef, afterCall(opusRef, first, swapped), tools));
        expect(sent(fake.seen[1]?.body)).toMatchObject([
          { role: "user" },
          {
            role: "assistant",
            content: [
              { type: "thinking", thinking: "two", signature: "sig-2" },
              { type: "thinking", thinking: "one", signature: "sig-1" },
              { type: "text", text: "Echoing." },
              { type: "tool_use", id: "call_1" },
            ],
          },
          { role: "user" },
        ]);
      }).pipe(Effect.scoped),
  );

  // pi-ai drops redacted thinking from a reply that came from a fake endpoint, so the reply is
  // written out as an official endpoint's would be.
  it.effect(
    "replays redacted thinking, which has no part, in its place when a plugin changes the text of the reply",
    () =>
      Effect.gen(function* () {
        const { fake, models } = yield* started;
        fake.answer([reply([])]);
        const assistant: Message = {
          role: "assistant",
          model: opusRef,
          parts: [
            { type: "text", text: "Echoing." },
            {
              type: "call",
              id: ToolCallId.make("call_1"),
              name: ToolName.make("test_echo"),
              input: { value: 1 },
            },
          ],
          native: {
            stopReason: "toolUse",
            content: [
              { type: "redactedThinking", data: "redacted-1" },
              { type: "text", text: "Echoing." },
              { type: "toolCall", id: "call_1", name: "test_echo", arguments: { value: 1 } },
            ],
          },
        };
        const result: Message = {
          role: "result",
          call: ToolCallId.make("call_1"),
          failed: false,
          parts: [{ type: "text", text: "1" }],
        };
        yield* models.reply(request(opusRef, [user("Echo 1."), lyon(assistant), result], tools));
        expect(sent(fake.seen[0]?.body)).toMatchObject([
          { role: "user" },
          {
            role: "assistant",
            content: [
              { type: "redacted_thinking", data: "redacted-1" },
              { type: "text", text: "Lyon." },
              { type: "tool_use", id: "call_1", name: "test_echo", input: { value: 1 } },
            ],
          },
          { role: "user" },
        ]);
      }).pipe(Effect.scoped),
  );
});
