import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import {
  type Message,
  type ModelRef,
  type ReplyPart,
  ToolCallId,
  ToolName,
} from "@usepico/models/api";
import { anthropicEvents } from "@usepico/pi/testing";
import {
  devin,
  fakeModel,
  refusesEncryptedReasoning,
  reply,
  status,
  stream,
} from "../../test/fake-model.ts";
import { authFile, copilotKey, request, startModels, tempDir, user } from "../../test/models.ts";
import { recordingProxy } from "../../test/recording-proxy.ts";
import {
  afterCall,
  ollama,
  reply1,
  resultNames,
  sent,
  shared,
  sharedResult,
  signedCall,
  started,
  toolNames,
  tools,
} from "../../test/provider.ts";

const opusRef: ModelRef = { provider: "github-copilot", model: "claude-opus-5.5", effort: "high" };
const lunaRef: ModelRef = { provider: "github-copilot", model: "gpt-6-luna" };
const sonnetRef: ModelRef = { provider: "github-copilot", model: "claude-sonnet-5.5" };

const unpricedRef: ModelRef = { provider: "github-copilot", model: "gpt-5" };

const textOf = (body: unknown) => JSON.stringify(body);

const withEnv = (name: string, value: string) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const before = Bun.env[name];
      Bun.env[name] = value;
      return before;
    }),
    (before) =>
      Effect.sync(() => {
        if (before === undefined) delete Bun.env[name];
        else Bun.env[name] = before;
      }),
  );

describe("the pico/pi provider", () => {
  it.effect.each([
    ["anthropic-messages", opusRef, "/v1/messages", 3, "call_1"],
    ["openai-responses", lunaRef, "/responses", 0, "call_1|fc_2"],
  ] as const)(
    "answers a %s reply with its parts, the 4 usage numbers and native, offering every tool given",
    ([, ref, path, cacheWrite, id]) =>
      Effect.gen(function* () {
        const { fake, models } = yield* started;
        fake.answer([reply(signedCall, { input: 12, output: 7, cacheRead: 100, cacheWrite: 3 })]);
        const result = reply1(yield* models.reply(request(ref, [user("Echo 1.")], tools)));
        expect(result).toMatchObject({
          content: [
            { type: "thinking", text: "plan" },
            { type: "text", text: "Echoing." },
            { type: "call", id, name: "test_echo", input: { value: 1 } },
          ],
          stop: "end",
          usage: { input: 12, output: 7, cacheRead: 100, cacheWrite },
        });
        expect(result.native).toBeDefined();
        expect(fake.seen.map((seen) => [seen.path, toolNames(seen.body)])).toEqual([
          [path, ["test_echo", "test_later"]],
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect("names each result's tool after the latest call with its id", () =>
    Effect.gen(function* () {
      const turn = (name: string): ReadonlyArray<Message> => [
        { role: "assistant", model: ollama, parts: [shared(name)] },
        sharedResult(name),
      ];
      expect(yield* resultNames([...turn("test_echo"), ...turn("test_later")])).toEqual([
        "test_echo",
        "test_later",
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect("names the results of calls that share an id after each call in order", () =>
    Effect.gen(function* () {
      const both: Message = {
        role: "assistant",
        model: ollama,
        parts: [shared("test_echo"), shared("test_later")],
      };
      expect(yield* resultNames([both, sharedResult("first"), sharedResult("second")])).toEqual([
        "test_echo",
        "test_later",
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
      expect(yield* models.reply(request(opusRef, [user("Hi.")]))).toMatchObject({
        _tag: "Reply",
        stop: "length",
      });
    }).pipe(Effect.scoped),
  );

  // claude-sonnet-5.5 lists per million tokens: input 2, output 10, cacheRead 0.1, cacheWrite 2.5.
  it.effect.each([
    ["input and output", { input: 1000, output: 500, cacheRead: 0, cacheWrite: 0 }, 0.007],
    [
      "cache reads",
      { input: 1200, output: 640, cacheRead: 52000, cacheWrite: 0 },
      (1200 * 2 + 640 * 10 + 52000 * 0.1) / 1e6,
    ],
    [
      "5-minute cache writes",
      { input: 1200, output: 640, cacheRead: 52000, cacheWrite: 3100 },
      (1200 * 2 + 640 * 10 + 52000 * 0.1 + 3100 * 2.5) / 1e6,
    ],
    [
      "a mix of 5-minute and 1-hour cache writes, the 1-hour ones at twice the input rate",
      { input: 1200, output: 640, cacheRead: 52000, cacheWrite: 3100, cacheWriteHour: 1000 },
      (1200 * 2 + 640 * 10 + 52000 * 0.1 + 2100 * 2.5 + 1000 * 4) / 1e6,
    ],
  ] as const)(
    "stores a priced model's reply with a cost from its list prices: %s",
    ([, counts, cost]) =>
      Effect.gen(function* () {
        const { fake, models } = yield* started;
        fake.answer([reply([{ type: "text", text: "Hi." }], counts)]);
        const { usage } = reply1(yield* models.reply(request(sonnetRef, [user("Hi.")])));
        expect(usage).toMatchObject({
          input: counts.input,
          output: counts.output,
          cacheRead: counts.cacheRead,
          cacheWrite: counts.cacheWrite,
        });
        expect(usage.cost).toBeCloseTo(cost, 12);
      }).pipe(Effect.scoped),
  );

  it.effect("stores a model the catalog lists without a price with no cost key", () =>
    Effect.gen(function* () {
      const { fake, models } = yield* started;
      fake.answer([reply([{ type: "text", text: "Hi." }])]);
      const { usage } = reply1(yield* models.reply(request(unpricedRef, [user("Hi.")])));
      expect(usage).toStrictEqual({ input: 10, output: 5, cacheRead: 0, cacheWrite: 0 });
    }).pipe(Effect.scoped),
  );

  it.effect("leaves the cost out when the provider's counts price to less than 0", () =>
    Effect.gen(function* () {
      const { fake, models } = yield* started;
      fake.answer([
        reply([{ type: "text", text: "Hi." }], {
          input: -1000,
          output: 0,
          cacheRead: 0,
          cacheWrite: 0,
        }),
      ]);
      const { usage } = reply1(yield* models.reply(request(sonnetRef, [user("Hi.")])));
      expect(usage).toStrictEqual({ input: -1000, output: 0, cacheRead: 0, cacheWrite: 0 });
    }).pipe(Effect.scoped),
  );

  it.effect("sends the model no cost in its next request", () =>
    Effect.gen(function* () {
      const { fake, models } = yield* started;
      fake.answer([reply(signedCall), reply([{ type: "text", text: "Done." }])]);
      const first = yield* models.reply(request(sonnetRef, [user("Echo 1.")]));
      expect(reply1(first).usage.cost).toBeGreaterThan(0);
      yield* models.reply(request(sonnetRef, afterCall(sonnetRef, first)));
      expect(JSON.stringify(fake.seen[1]?.body)).not.toMatch(/cost/iu);
    }).pipe(Effect.scoped),
  );

  it.effect("replays a reply to the model that wrote it with its signed thinking", () =>
    Effect.gen(function* () {
      const { fake, models } = yield* started;
      fake.answer([reply(signedCall), reply([{ type: "text", text: "Done." }])]);
      const first = yield* models.reply(request(opusRef, [user("Echo 1.")]));
      expect(yield* models.reply(request(opusRef, afterCall(opusRef, first)))).toMatchObject({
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
      const luna = yield* models.reply(request(lunaRef, [user("Echo 1.")]));
      yield* models.reply(request(lunaRef, afterCall(lunaRef, luna)));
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

  it.effect.each([
    ["to replay", refusesEncryptedReasoning],
    [
      "with a 400",
      status(
        400,
        {},
        '{"error":{"code":"invalid_encrypted_content","message":"The encrypted content could not be verified."}}',
      ),
    ],
  ] as const)(
    "sends a request again without the encrypted reasoning the provider refused %s",
    ([, refusal]) =>
      Effect.gen(function* () {
        const { fake, models } = yield* started;
        fake.answer([reply(signedCall), refusal, reply([{ type: "text", text: "Done." }])]);
        const first = yield* models.reply(request(lunaRef, [user("Echo 1.")]));
        expect(yield* models.reply(request(lunaRef, afterCall(lunaRef, first)))).toMatchObject({
          _tag: "Reply",
          content: [{ type: "text", text: "Done." }],
        });
        expect(
          fake.seen.map(({ body }) => textOf(body).includes('"encrypted_content":"sig-1"')),
        ).toEqual([false, true, false]);
      }).pipe(Effect.scoped),
  );

  it.effect.each([
    ["a second refusal", refusesEncryptedReasoning, "Rejected"],
    ["a 503", status(503, {}, '{"error":{"message":"overloaded"}}'), "Transient"],
  ] as const)(
    "sends it again without the encrypted reasoning only once, and %s of that request ends the call",
    ([, second, tag]) =>
      Effect.gen(function* () {
        const { fake, models } = yield* started;
        fake.answer([reply(signedCall), refusesEncryptedReasoning, second]);
        const first = yield* models.reply(request(lunaRef, [user("Echo 1.")]));
        expect(yield* models.reply(request(lunaRef, afterCall(lunaRef, first)))).toMatchObject({
          _tag: "Error",
          error: { _tag: tag },
        });
        expect(fake.seen).toHaveLength(3);
      }).pipe(Effect.scoped),
  );

  it.effect("replays a reply a plugin edited, or another model wrote, without its signatures", () =>
    Effect.gen(function* () {
      const { fake, models } = yield* started;
      fake.answer([reply(signedCall), reply([{ type: "text", text: "Done." }])]);
      const first = yield* models.reply(request(opusRef, [user("Echo 1.")]));
      const withoutThinking = (message: Message) =>
        message.role === "assistant"
          ? { ...message, parts: message.parts.filter((part) => part.type !== "thinking") }
          : message;
      yield* models.reply(request(opusRef, afterCall(opusRef, first, withoutThinking)));
      yield* models.reply(request(lunaRef, afterCall(opusRef, first)));
      yield* models.reply(request(sonnetRef, afterCall(opusRef, first)));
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

  it.effect(
    "replays the parts of a reply a plugin edited as edited, and the rest with their signatures",
    () =>
      Effect.gen(function* () {
        const { fake, models } = yield* started;
        const editing = (edit: (part: ReplyPart) => ReplyPart) => (message: Message) =>
          message.role === "assistant" ? { ...message, parts: message.parts.map(edit) } : message;
        const newInput = editing((p) => (p.type === "call" ? { ...p, input: { value: 2 } } : p));
        const thinkingCall = signedCall.filter(({ type }) => type !== "text");
        fake.answer([reply(signedCall), reply(signedCall), reply(thinkingCall), reply([])]);
        const opus = yield* models.reply(request(opusRef, [user("Echo 1.")], tools));
        const luna = yield* models.reply(request(lunaRef, [user("Echo 1.")], tools));
        const opusCall = yield* models.reply(request(opusRef, [user("Echo 1.")], tools));
        const said = editing((p) => (p.type === "call" ? p : { ...p, text: `${p.text}, edited` }));
        yield* models.reply(request(opusRef, afterCall(opusRef, opus, said), tools));
        // pi-ai names an unsigned message after its place in the conversation, here not the fake's msg_1.
        yield* models.reply(request(lunaRef, [user("Hi."), ...afterCall(lunaRef, luna, newInput)]));
        const ok: Message = {
          role: "assistant",
          model: opusRef,
          parts: [{ type: "text", text: "Ok." }],
        };
        yield* models.reply(
          request(opusRef, [...afterCall(opusRef, opusCall, newInput), ok, user("Again.")]),
        );
        expect(sent(fake.seen[3]?.body)).toMatchObject([
          { role: "user" },
          {
            role: "assistant",
            content: [{ type: "text", text: "Echoing., edited" }, { type: "tool_use" }],
          },
          { role: "user" },
        ]);
        expect(sent(fake.seen[4]?.body)).toMatchObject([
          { role: "developer" },
          { role: "user" },
          { role: "user" },
          { type: "reasoning", encrypted_content: "sig-1" },
          { type: "message", id: "msg_1", content: [{ type: "output_text", text: "Echoing." }] },
          { type: "function_call", call_id: "call_1", arguments: '{"value":2}' },
          { type: "function_call_output" },
        ]);
        expect(textOf(fake.seen[5]?.body)).toContain('"signature":"sig-1"');
      }).pipe(Effect.scoped),
  );

  it.effect.each([
    [
      "a block that lacks the fields pi-ai reads",
      { stopReason: "toolUse", content: [{ type: "toolCall", id: "call_1", name: "test_echo" }] },
    ],
    [
      "a call no tool can have",
      {
        stopReason: "toolUse",
        content: [
          { type: "thinking", thinking: "plan", thinkingSignature: "sig-1" },
          { type: "text", text: "Echoing." },
          { type: "toolCall", id: "call_1", name: "bad/name", arguments: { value: 1 } },
        ],
      },
    ],
    [
      "a call without an id",
      {
        stopReason: "toolUse",
        content: [
          { type: "thinking", thinking: "plan", thinkingSignature: "sig-1" },
          { type: "toolCall", id: "", name: "test_echo", arguments: { value: 1 } },
        ],
      },
    ],
  ] as const)("replays a reply whose native holds %s from its parts alone", ([, native]) =>
    Effect.gen(function* () {
      const { fake, models } = yield* started;
      fake.answer([reply(signedCall), reply([{ type: "text", text: "Done." }])]);
      const first = yield* models.reply(request(opusRef, [user("Echo 1.")]));
      const broken = (message: Message) =>
        message.role === "assistant" ? { ...message, native } : message;
      expect(
        yield* models.reply(request(opusRef, afterCall(opusRef, first, broken))),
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

  it.effect("replays a call's input as it was given, though the input is not an object", () =>
    Effect.gen(function* () {
      const { fake, models } = yield* started;
      fake.answer([reply([{ type: "text", text: "Done." }])]);
      const call: Message = {
        role: "assistant",
        model: opusRef,
        parts: [
          {
            type: "call",
            id: ToolCallId.make("call_1"),
            name: ToolName.make("test_echo"),
            input: [1, 2],
          },
        ],
      };
      const result: Message = {
        role: "result",
        call: ToolCallId.make("call_1"),
        failed: false,
        parts: [{ type: "text", text: "3" }],
      };
      yield* models.reply(request(opusRef, [user("Add 1 and 2."), call, result], tools));
      expect(sent(fake.seen[0]?.body)).toMatchObject([
        { role: "user" },
        { role: "assistant", content: [{ type: "tool_use", id: "call_1", input: [1, 2] }] },
        { role: "user" },
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "replays its own reply with signed thinking whole, though a call's input is not an object",
    () =>
      Effect.gen(function* () {
        const { fake, models } = yield* started;
        fake.answer([
          reply([
            { type: "thinking", text: "plan", signature: "sig-1" },
            { type: "call", id: "call_1", name: "test_echo", input: [1, 2] },
          ]),
          reply([{ type: "text", text: "Done." }]),
        ]);
        const first = reply1(yield* models.reply(request(opusRef, [user("Add 1 and 2.")], tools)));
        expect(first.content).toEqual([
          { type: "thinking", text: "plan" },
          { type: "call", id: "call_1", name: "test_echo", input: [1, 2] },
        ]);
        yield* models.reply(request(opusRef, afterCall(opusRef, first), tools));
        expect(sent(fake.seen[1]?.body)).toMatchObject([
          { role: "user" },
          {
            role: "assistant",
            content: [
              { type: "thinking", thinking: "plan", signature: "sig-1" },
              { type: "tool_use", id: "call_1", name: "test_echo", input: [1, 2] },
            ],
          },
          { role: "user", content: [{ type: "tool_result", tool_use_id: "call_1" }] },
        ]);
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
          const result = yield* models.reply(request(ref, [user("Hi.")]));
          expect(result._tag === "Error" && result.error.message).toContain("***");
          expect(textOf(result)).not.toContain("tid=fake");
          expect(textOf(result)).not.toContain("raw-http-request");
        }
      }).pipe(Effect.scoped),
  );

  const jsonOf = (value: unknown) => JSON.stringify(value);
  const slashesEscaped = (value: unknown) => JSON.stringify(value).replaceAll("/", "\\/");
  const textAfter = (value: unknown) => JSON.stringify(value).replace(/"\}\}$/u, ' again"}}');
  it.effect.each([
    ["anthropic-messages", "JSON-escaped", opusRef, jsonOf],
    ["openai-responses", "JSON-escaped", lunaRef, jsonOf],
    ["anthropic-messages", "JSON-escaped with its slashes escaped", opusRef, slashesEscaped],
    ["openai-responses", "JSON-escaped with its slashes escaped", lunaRef, slashesEscaped],
    ["anthropic-messages", "JSON-escaped, with text after it", opusRef, textAfter],
  ] as const)("%s: keeps a key out of a failure that echoes it %s", ([, , ref, encode]) =>
    Effect.gen(function* () {
      const fake = yield* fakeModel;
      const key =
        'tid=fake"quote\\backslash/solidus;exp=9999999999;proxy-ep=proxy.individual.githubcopilot.com';
      const file = yield* authFile(yield* tempDir, { "github-copilot": key });
      const models = yield* startModels({ authFile: file }, { fakeUrl: fake.url });
      fake.answer([
        (request) =>
          new Response(
            encode({
              error: {
                type: "api_error",
                message: `refused ${request.headers.get("authorization")}`,
              },
            }),
            { status: 503, headers: { "content-type": "application/json" } },
          ),
      ]);
      const result = yield* models.reply(request(ref, [user("Hi.")]));
      expect(result._tag === "Error" && result.error.message).toContain("***");
      expect(textOf(result)).not.toContain("quote");
      expect(textOf(result)).not.toContain("backslash");
      expect(textOf(result)).not.toContain("solidus");
    }).pipe(Effect.scoped),
  );

  it.effect("keeps the login token pi-ai sends out of a failure that echoes it", () =>
    Effect.gen(function* () {
      const fake = yield* fakeModel;
      const access = "gho_loginToken0123456789";
      const file = yield* authFile(yield* tempDir, {
        "github-copilot": {
          type: "oauth",
          access,
          refresh: access,
          expires: 4_102_444_800_000,
        },
      });
      const models = yield* startModels({ authFile: file }, { fakeUrl: fake.url });
      fake.answer([
        (request) =>
          new Response(
            JSON.stringify({
              error: {
                type: "invalid_request_error",
                message: `refused ${request.headers.get("authorization")}`,
              },
            }),
            { status: 400, headers: { "content-type": "application/json" } },
          ),
      ]);
      const result = yield* models.reply(request(opusRef, [user("Hi.")]));
      expect(result._tag === "Error" && result.error.message).toContain("refused ***");
      expect(textOf(result)).not.toContain(access);
      const bare = `{"error":{"type":"invalid_request_error","message":"refused ${access}"}}`;
      fake.answer([status(400, {}, bare)]);
      const echoed = yield* models.reply(request(opusRef, [user("Hi.")]));
      expect(echoed._tag === "Error" && echoed.error.message).toContain('"refused ***"');
    }).pipe(Effect.scoped),
  );

  it.effect("keeps a token pi-ai fetched and sent in the request body out of a failure", () =>
    Effect.gen(function* () {
      const fake = yield* fakeModel;
      const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJwaWNvLXRlc3QifQ.c2lnbmF0dXJlLTAxMjM0NTY3";
      const file = yield* authFile(yield* tempDir, {
        "github-copilot": copilotKey,
        devin: "devin-key-0123456789",
      });
      const models = yield* startModels({ authFile: file }, { fakeUrl: fake.url });
      fake.answer([
        devin(
          jwt,
          () =>
            new Response(JSON.stringify({ code: "invalid_argument", message: `bad jwt ${jwt}` }), {
              status: 400,
              headers: { "content-type": "application/json" },
            }),
        ),
      ]);
      const result = yield* models.reply(
        request({ provider: "devin", model: "swe-1-6" }, [user("Hi.")]),
      );
      expect(fake.seen.map(({ path }) => path.split("/").at(-1))).toEqual([
        "GetUserJwt",
        "GetChatMessage",
      ]);
      expect(result._tag === "Error" && result.error.message).toContain("bad jwt ***");
      expect(textOf(result)).not.toContain("eyJ");
      const key = '{"code":"invalid_argument","message":"for key devin-key-0123456789"}';
      fake.answer([devin(jwt, status(400, {}, key))]);
      const echoed = yield* models.reply(
        request({ provider: "devin", model: "swe-1-6" }, [user("Hi.")]),
      );
      expect(echoed._tag === "Error" && echoed.error.message).toMatch(/for key \*\*\*$/u);
    }).pipe(Effect.scoped),
  );

  it.effect("writes no request recording when PI_REQ_DEBUG asks pi-ai for one", () =>
    Effect.gen(function* () {
      const recordings = () => [...new Bun.Glob("rr-session-*").scanSync({ cwd: process.cwd() })];
      const before = recordings();
      yield* Effect.addFinalizer(() =>
        Effect.promise(async () => {
          for (const path of recordings())
            if (!before.includes(path)) await Bun.file(`${process.cwd()}/${path}`).delete();
        }),
      );
      yield* withEnv("PI_REQ_DEBUG", "1");
      const { fake, models } = yield* started;
      fake.answer([reply([{ type: "text", text: "Hello." }])]);
      expect(yield* models.reply(request(opusRef, [user("Hi.")]))).toMatchObject({
        _tag: "Reply",
      });
      expect(recordings()).toEqual(before);
    }).pipe(Effect.scoped),
  );

  // A host no resolver knows: a request that skipped the proxy fails before it leaves the machine.
  it.effect("sends a direct Anthropic request through the standard proxy, as pi-ai does", () =>
    Effect.gen(function* () {
      const proxy = yield* recordingProxy;
      for (const name of ["HTTPS_PROXY", "https_proxy"])
        yield* withEnv(name, `http://127.0.0.1:${proxy.port}`);
      for (const name of ["NO_PROXY", "no_proxy", "PI_PROXY", "PI_PROXY_ANTHROPIC"])
        yield* withEnv(name, "");
      yield* withEnv("ANTHROPIC_BASE_URL", "https://egress-check.invalid");
      const file = yield* authFile(yield* tempDir, {
        "github-copilot": copilotKey,
        anthropic: "stored-key-1",
      });
      const models = yield* startModels({
        authFile: file,
      });
      const result = yield* models.reply(
        request({ provider: "anthropic", model: "claude-fable-5" }, [user("Hi.")]),
      );
      expect(result).toMatchObject({ _tag: "Error", error: { _tag: "Transient" } });
      expect(proxy.lines).toEqual(["CONNECT egress-check.invalid:443 HTTP/1.1"]);
    }).pipe(Effect.scoped),
  );
});
