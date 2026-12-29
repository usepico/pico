import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { type Message, type ModelRef, ToolCallId, ToolName } from "@usepico/models/api";
import { reply } from "../../test/fake-model.ts";
import { request, user } from "../../test/models.ts";
import { reply1, sent, started } from "../../test/provider.ts";

const opus: ModelRef = { provider: "github-copilot", model: "claude-opus-5.5", effort: "high" };

const lunaRef: ModelRef = { provider: "github-copilot", model: "gpt-6-luna" };

const assistant = (parts: Extract<Message, { role: "assistant" }>["parts"]): Message => ({
  role: "assistant",
  model: opus,
  parts,
});

const history = (users: number, calls: number): ReadonlyArray<Message> => [
  ...Array.from({ length: users - 1 }, (_, at): ReadonlyArray<Message> => [
    user(`question ${at + 1}`),
    assistant([{ type: "text", text: `answer ${at + 1}` }]),
  ]).flat(),
  user(`question ${users}`),
  ...Array.from({ length: calls }, (_, at): ReadonlyArray<Message> => [
    assistant([
      {
        type: "call",
        id: ToolCallId.make(`call_${at}`),
        name: ToolName.make("test_echo"),
        input: { value: at },
      },
    ]),
    {
      role: "result",
      call: ToolCallId.make(`call_${at}`),
      failed: false,
      parts: [{ type: "text", text: `result ${at}` }],
    },
  ]).flat(),
];

type Wire = ReadonlyArray<{ readonly role: string; readonly content: unknown }>;

const wireOf = (body: unknown): Wire => {
  const messages = sent(body);
  if (!Array.isArray(messages)) throw new Error("the body has no messages");
  return messages;
};

const textOf = (value: unknown) => JSON.stringify(value);

const marked = (message: Wire[number] | undefined) => textOf(message).includes("cache_control");

const markers = (body: unknown) => textOf(body).split("cache_control").length - 1;

const withoutMarks = (messages: Wire) =>
  textOf(messages).replaceAll(/,"cache_control":\{[^}]*\}/g, "");

const send = (messages: ReadonlyArray<Message>, tail: ReadonlyArray<string>, ref = opus) =>
  Effect.gen(function* () {
    const { fake, models } = yield* started;
    fake.answer([reply([{ type: "text", text: "ok" }])]);
    reply1(yield* models.reply({ ...request(ref, messages), tail }));
    const body = fake.seen[0]?.body;
    return { body, wire: wireOf(body) };
  });

const stored = (text: string): Message => ({
  role: "user",
  parts: [{ type: "text", text: `[from fold]\n${text}` }],
});

describe("a request's tail", () => {
  it.effect.each([14, 15, 30])(
    "keeps the breakpoint off it and on the newest tool result with %i user messages",
    (users) =>
      Effect.gen(function* () {
        const { wire, body } = yield* send(history(users, 2), ["[from fold]\nledger"]);
        const last = wire.length - 1;
        expect(wire[last]?.role).toBe("user");
        expect(textOf(wire[last])).toContain("ledger");
        expect(marked(wire[last])).toBe(false);
        expect(marked(wire[last - 1])).toBe(true);
        expect(textOf(wire[last - 1])).toContain("result 1");
        if (users >= 15) {
          const checkpoint = wire.findIndex((message) =>
            textOf(message).includes(`question ${users - (users % 15)}"`),
          );
          expect(marked(wire[checkpoint])).toBe(true);
        }
        expect(markers(body)).toBeLessThanOrEqual(4);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "lets the next request read everything up to the newest tool result from the cache",
    () =>
      Effect.gen(function* () {
        const first = yield* send(history(15, 2), ["one"]);
        const second = yield* send(history(15, 3), ["two, longer"]);
        const upTo = first.wire.length - 1;
        expect(withoutMarks(second.wire.slice(0, upTo))).toBe(
          withoutMarks(first.wire.slice(0, upTo)),
        );
        expect(marked(second.wire[second.wire.length - 2])).toBe(true);
        expect(marked(second.wire[second.wire.length - 1])).toBe(false);
      }),
  );

  it.effect("sends the same body without a tail as an empty tail", () =>
    Effect.gen(function* () {
      const none = yield* send(history(15, 2), []);
      const { fake, models } = yield* started;
      fake.answer([reply([{ type: "text", text: "ok" }])]);
      reply1(yield* models.reply(request(opus, history(15, 2))));
      expect(textOf(fake.seen[0]?.body)).toBe(textOf(none.body));
      expect(marked(none.wire[none.wire.length - 1])).toBe(true);
    }),
  );

  it.effect("gives a stored user message at the end its breakpoint", () =>
    Effect.gen(function* () {
      const { wire } = yield* send([...history(15, 2), stored("kept")], []);
      expect(marked(wire[wire.length - 1])).toBe(true);
    }),
  );

  it.effect("sends the tail text last in an OpenAI request", () =>
    Effect.gen(function* () {
      const { body } = yield* send(history(3, 1), ["ledger"], lunaRef);
      const text = textOf(body);
      expect(text.lastIndexOf("ledger")).toBeGreaterThan(text.lastIndexOf("result 0"));
    }),
  );
});
