import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import type { ActionFailed } from "@usepico/kernel-api";
import { type Message, type ModelRef, ModelsApi, ToolName } from "@usepico/models/api";
import { fakeModel, reply, status } from "../test/fake-model.ts";
import { authFile, startModels, tempDir, user } from "../test/models.ts";

const gpt5: ModelRef = { provider: "openai", model: "gpt-5" };
const fable: ModelRef = { provider: "anthropic", model: "claude-fable-5" };
const gpt5High: ModelRef = { provider: "openai", model: "gpt-5", effort: "high" };

const started = Effect.gen(function* () {
  const fake = yield* fakeModel;
  const file = yield* authFile(yield* tempDir, {
    openai: "sk-test-0123456789",
    anthropic: "sk-ant-test-0123456789",
  });
  const models = yield* startModels({ authFile: file }, { fakeUrl: fake.url });
  return { fake, models };
});

const field = (body: unknown, name: string): unknown =>
  typeof body === "object" && body !== null && name in body
    ? (body as Record<string, unknown>)[name]
    : undefined;

const toolNames = (body: unknown) =>
  (field(body, "tools") as ReadonlyArray<{ readonly name: string }>).map(({ name }) => name);

// A wire tool's name, description, schema and strict flag, without the request options pi-ai adds
// beside them.
const wireTools = (body: unknown, schema: "input_schema" | "parameters") =>
  (field(body, "tools") as ReadonlyArray<Record<string, unknown>>).map((tool) => ({
    name: tool["name"],
    description: tool["description"],
    [schema]: tool[schema],
    strict: tool["strict"],
  }));

// The answer, or the reason the call failed, so an unexpected answer fails as an assertion.
const outcome = <A>(call: Effect.Effect<A, ActionFailed>) =>
  Effect.map(Effect.result(call), (result) =>
    Result.isFailure(result) ? result.failure.reason : result.success,
  );

const textOf = (value: unknown): string => JSON.stringify(value);

const addTodo = {
  name: ToolName.make("acme_todo_add"),
  description: "Add a todo",
  input: { type: "object", properties: { title: { type: "string" } } },
};

describe("pico/models' API", () => {
  it("has two actions, pico/models/check and pico/models/reply", () => {
    expect(Object.values(ModelsApi.actions).map(({ name }) => name)).toEqual([
      "pico/models/check",
      "pico/models/reply",
    ]);
    // @ts-expect-error pico/models has no select action
    expect(ModelsApi.actions.select).toBeUndefined();
    // @ts-expect-error pico/models has no complete action
    expect(ModelsApi.actions.complete).toBeUndefined();
  });
});

describe("pico/models/check", () => {
  it.effect(
    "answers the context window pi-catalog lists for a catalog model pico/models supports, with or without an effort it lists, and null when the catalog lists none, and refuses, naming why and sending no request, a model the catalog lacks or pico/models does not support, or an effort the model does not list",
    () =>
      Effect.gen(function* () {
        const { fake, models } = yield* started;
        for (const [model, contextWindow] of [
          [{ provider: "anthropic", model: "claude-sonnet-4-5" }, 200000],
          [gpt5, 400000],
          [gpt5High, 400000],
          [{ provider: "openrouter", model: "aion-labs/aion-2.0" }, 131072],
          [{ provider: "aimlapi", model: "alibaba/qwen-max" }, null],
        ] as const)
          expect(yield* outcome(models.check(model))).toStrictEqual({ contextWindow });
        for (const [model, message] of [
          [{ provider: "nope", model: "xx" }, "the model catalog has no provider nope"],
          [{ provider: "openai", model: "gpt-0" }, "the model catalog has no openai/gpt-0"],
          [
            { provider: "openai", model: "text-embedding-3-large" },
            "pico/models does not support openai/text-embedding-3-large: pi-ai has no chat request for api openai-embeddings",
          ],
          [
            { provider: "openai", model: "gpt-5", effort: "ultra" },
            "effort ultra is not supported by openai/gpt-5; supported efforts: minimal, low, medium, high",
          ],
        ] as const)
          expect(yield* outcome(models.check(model))).toMatchObject({ _tag: "Failed", message });
        expect(fake.seen).toEqual([]);
      }).pipe(Effect.scoped),
  );
});

describe("pico/models/reply", () => {
  it.effect("answers the model's text with the model, stop end and the 4 usage numbers", () =>
    Effect.gen(function* () {
      const { fake, models } = yield* started;
      fake.answer([
        reply([{ type: "text", text: "先看一下电源" }], {
          input: 10,
          output: 5,
          cacheRead: 0,
          cacheWrite: 0,
        }),
      ]);
      const answer = yield* models.reply({ model: gpt5, messages: [user("打印机打印不了")] });
      expect(answer).toMatchObject({
        _tag: "Reply",
        model: gpt5,
        content: [{ type: "text", text: "先看一下电源" }],
        stop: "end",
        usage: { input: 10, output: 5, cacheRead: 0, cacheWrite: 0 },
      });
      expect(Object.keys(answer).toSorted()).toEqual(
        ["_tag", "content", "model", "native", "stop", "usage"].toSorted(),
      );
      expect(fake.seen).toHaveLength(1);
      expect(textOf(fake.seen[0]?.body)).toContain("打印机打印不了");
    }).pipe(Effect.scoped),
  );

  it.effect.each([
    [
      "anthropic-messages",
      fable,
      "call_1",
      (body: unknown) => wireTools(body, "input_schema"),
      // normalizeAnthropicToolSchema in pi-ai's providers/anthropic.ts closes the object, and its
      // convertTools passes required: [] when the schema lists none.
      [
        {
          name: "acme_todo_add",
          description: "Add a todo",
          input_schema: {
            type: "object",
            properties: { title: { type: "string" } },
            required: [],
            additionalProperties: false,
          },
        },
      ],
      (body: unknown) => field(body, "messages"),
      [
        { role: "user" },
        {
          role: "assistant",
          content: [
            { type: "tool_use", id: "call_1", name: "acme_todo_add", input: { title: "买墨盒" } },
          ],
        },
        {
          role: "user",
          content: [
            { type: "tool_result", tool_use_id: "call_1", content: [{ type: "text", text: "ok" }] },
          ],
        },
      ],
    ],
    [
      "openai-responses",
      gpt5,
      // pi-ai keeps the id of OpenAI's output item with the call id, to replay the call.
      "call_1|fc_0",
      (body: unknown) => wireTools(body, "parameters"),
      // A strict tool would get every property required and an optional one made nullable.
      [
        {
          name: "acme_todo_add",
          description: "Add a todo",
          parameters: { type: "object", properties: { title: { type: "string" } } },
          strict: false,
        },
      ],
      (body: unknown) => field(body, "input"),
      [
        { role: "user" },
        { type: "function_call", call_id: "call_1", name: "acme_todo_add" },
        { type: "function_call_output", call_id: "call_1", output: "ok" },
      ],
    ],
  ] as const)(
    "%s: sends each tool under its own name, answers the model's call to it, and sends the call and its result in the next request",
    ([, model, id, toolsOf, tools, messagesOf, sent]) =>
      Effect.gen(function* () {
        const { fake, models } = yield* started;
        fake.answer([
          reply([
            { type: "call", id: "call_1", name: "acme_todo_add", input: { title: "买墨盒" } },
          ]),
          reply([{ type: "text", text: "加好了" }]),
        ]);
        const first = yield* models.reply({
          model,
          tools: [addTodo],
          messages: [user("记一下买墨盒")],
        });
        expect(toolsOf(fake.seen[0]?.body)).toEqual(tools);
        if (first._tag !== "Reply") return expect.unreachable(String(first._tag));
        expect(first.content).toEqual([
          { type: "call", id, name: "acme_todo_add", input: { title: "买墨盒" } },
        ]);
        const call = first.content[0];
        if (call?.type !== "call") return expect.unreachable();
        const messages: ReadonlyArray<Message> = [
          user("记一下买墨盒"),
          {
            role: "assistant",
            model,
            parts: first.content,
            ...(first.native === undefined ? {} : { native: first.native }),
          },
          { role: "result", call: call.id, failed: false, parts: [{ type: "text", text: "ok" }] },
        ];
        expect(yield* models.reply({ model, tools: [addTodo], messages })).toMatchObject({
          _tag: "Reply",
          content: [{ type: "text", text: "加好了" }],
        });
        expect(messagesOf(fake.seen[1]?.body)).toMatchObject(sent);
        expect(toolsOf(fake.seen[1]?.body)).toEqual(tools);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "refuses as invalid input, before any request, a tool name with a character providers refuse, a digit or - first, or more than 64 characters",
    () =>
      Effect.gen(function* () {
        const { fake, models } = yield* started;
        fake.answer([reply([{ type: "text", text: "Hello." }])]);
        for (const name of [
          "acme/todo/add",
          "a".repeat(65),
          "",
          "acme.todo",
          "3d_print_start",
          "-tool",
        ]) {
          const answer = yield* outcome(
            models.reply({
              model: gpt5,
              tools: [{ ...addTodo, name: name as ToolName }],
              messages: [user("Hi.")],
            }),
          );
          expect(answer).toMatchObject({ _tag: "Invalid" });
        }
        expect(fake.seen).toEqual([]);
        const longest = ToolName.make(`${"a_".repeat(31)}az`);
        expect(longest).toHaveLength(64);
        expect(
          yield* models.reply({
            model: gpt5,
            tools: [
              { ...addTodo, name: longest },
              { ...addTodo, name: ToolName.make("Acme-Todo_2") },
              { ...addTodo, name: ToolName.make("_x") },
              { ...addTodo, name: ToolName.make("acme_todo_add") },
            ],
            messages: [user("Hi.")],
          }),
        ).toMatchObject({ _tag: "Reply" });
        expect(toolNames(fake.seen[0]?.body)).toEqual([
          longest,
          "Acme-Todo_2",
          "_x",
          "acme_todo_add",
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect.each([
    ["a tool name no tool can have", "call_1", "bad/name", 'a tool named "bad/name"'],
    [
      "a tool name that starts with a digit",
      "call_1",
      "3d_print_start",
      'a tool named "3d_print_start"',
    ],
    ["no call id", "", "acme_todo_add", "acme_todo_add without a call id"],
  ] as const)(
    "answers a reply whose call has %s as Rejected, naming the call, and sends it once",
    ([, id, name, named]) =>
      Effect.gen(function* () {
        const { fake, models } = yield* started;
        fake.answer([
          reply([{ type: "call", id, name, input: {} }]),
          reply([{ type: "text", text: "Hello." }]),
        ]);
        const answer = yield* models.reply({
          model: fable,
          tools: [addTodo],
          messages: [user("Hi.")],
        });
        expect(answer).toStrictEqual({
          _tag: "Error",
          model: fable,
          error: { _tag: "Rejected", message: expect.stringContaining(named) },
        });
        expect(fake.seen).toHaveLength(1);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "refuses, naming why, before any request or credential read, a model the catalog lacks or pico/models does not support, or an effort the model does not list",
    () =>
      Effect.gen(function* () {
        const fake = yield* fakeModel;
        fake.answer([reply([{ type: "text", text: "Hello." }])]);
        const models = yield* startModels(
          { authFile: `${yield* tempDir}/missing/agent.db` },
          { fakeUrl: fake.url },
        );
        for (const [model, message] of [
          [{ provider: "nope", model: "xx" }, "the model catalog has no provider nope"],
          [{ provider: "openai", model: "gpt-0" }, "the model catalog has no openai/gpt-0"],
          [
            { provider: "cursor", model: "claude-4-sonnet" },
            "pico/models does not support cursor/claude-4-sonnet: pi-ai reaches Cursor over its own HTTP/2 connection, which pico/models cannot watch, so one call could send more than one request",
          ],
          [
            { provider: "openai", model: "gpt-5", effort: "ultra" },
            "effort ultra is not supported by openai/gpt-5; supported efforts: minimal, low, medium, high",
          ],
        ] as const) {
          const answer = yield* outcome(models.reply({ model, messages: [user("Hi.")] }));
          expect(answer).toMatchObject({ _tag: "Failed", message });
        }
        expect(fake.seen).toEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect("sends a model's effort as its reasoning effort, and none without one", () =>
    Effect.gen(function* () {
      const { fake, models } = yield* started;
      fake.answer([reply([{ type: "text", text: "Hello." }])]);
      expect(yield* models.reply({ model: gpt5High, messages: [user("Hi.")] })).toMatchObject({
        _tag: "Reply",
        model: gpt5High,
      });
      expect(yield* models.reply({ model: gpt5, messages: [user("Hi.")] })).toMatchObject({
        _tag: "Reply",
        model: gpt5,
      });
      expect(fake.seen.map(({ body }) => field(field(body, "reasoning"), "effort"))).toEqual([
        "high",
        undefined,
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "answers a provider's failure as an Error on the model, after one request: a 429 transient with its wait, a 400 rejected with its status, a prompt too long an overflow",
    () =>
      Effect.gen(function* () {
        const { fake, models } = yield* started;
        const call = () => models.reply({ model: gpt5, messages: [user("Hi.")] });
        fake.answer([status(429, { "retry-after": "2" }), reply([{ type: "text", text: "late" }])]);
        expect(yield* call()).toEqual({
          _tag: "Error",
          model: gpt5,
          error: { _tag: "Transient", after: 2000, message: expect.any(String) },
        });
        expect(fake.seen).toHaveLength(1);
        fake.answer([
          status(
            400,
            {},
            textOf({ error: { type: "invalid_request_error", message: "bad field" } }),
          ),
        ]);
        expect(yield* call()).toMatchObject({
          _tag: "Error",
          model: gpt5,
          error: { _tag: "Rejected", status: 400 },
        });
        fake.answer([
          status(
            400,
            {},
            textOf({
              error: {
                type: "invalid_request_error",
                code: "context_length_exceeded",
                message: "Your input exceeds the context window of this model.",
              },
            }),
          ),
        ]);
        expect(yield* call()).toMatchObject({
          _tag: "Error",
          model: gpt5,
          error: { _tag: "Overflow" },
        });
        expect(fake.seen).toHaveLength(3);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "sends every tool to OpenAI with strict false, so an optional field stays optional and a free-form one stays free-form",
    () =>
      Effect.gen(function* () {
        const { fake, models } = yield* started;
        fake.answer([reply([{ type: "text", text: "Hello." }])]);
        const runTool = {
          name: ToolName.make("tool_run"),
          description: "Run a tool by name.",
          input: {
            type: "object",
            properties: {
              name: { type: "string" },
              args: { type: "object", additionalProperties: true },
            },
            required: ["name", "args"],
          },
        };
        yield* models.reply({ model: gpt5, tools: [addTodo, runTool], messages: [user("Hi.")] });
        expect(wireTools(fake.seen[0]?.body, "parameters")).toEqual([
          {
            name: "acme_todo_add",
            description: "Add a todo",
            parameters: { type: "object", properties: { title: { type: "string" } } },
            strict: false,
          },
          {
            name: "tool_run",
            description: "Run a tool by name.",
            parameters: {
              type: "object",
              properties: {
                name: { type: "string" },
                args: { type: "object", properties: {}, additionalProperties: true },
              },
              required: ["name", "args"],
            },
            strict: false,
          },
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "sends cacheKey as the OpenAI prompt cache key, and without it the key pi-ai makes up for each request",
    () =>
      Effect.gen(function* () {
        const { fake, models } = yield* started;
        fake.answer([reply([{ type: "text", text: "Hello." }])]);
        const cacheKey = "01KDVDNA006WS0A7AS7VS1T4TR";
        for (const _ of [1, 2])
          yield* models.reply({ model: gpt5, messages: [user("Hi.")], cacheKey });
        for (const _ of [1, 2]) yield* models.reply({ model: gpt5, messages: [user("Hi.")] });
        const keys = fake.seen.map(({ body }) => field(body, "prompt_cache_key"));
        expect(keys.slice(0, 2)).toEqual([cacheKey, cacheKey]);
        expect(keys.slice(2)).toEqual([expect.any(String), expect.any(String)]);
        expect(new Set([cacheKey, ...keys.slice(2)]).size).toBe(3);
      }).pipe(Effect.scoped),
  );
});
