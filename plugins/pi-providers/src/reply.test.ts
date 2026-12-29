import { describe, expect, it } from "@effect/vitest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Result from "effect/Result";
import * as TestClock from "effect/testing/TestClock";
import { Action, type ActionFailed, Hooks, Plugin } from "@usepico/kernel-api";
import { type ModelRef, ModelsApi, ToolName } from "@usepico/models/api";
import { replyWith } from "@usepico/models/testing";
import { fakeModel, hang, reply } from "../test/fake-model.ts";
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
const wireTools = (body: unknown) =>
  (field(body, "tools") as ReadonlyArray<Record<string, unknown>>).map((tool) => ({
    name: tool["name"],
    description: tool["description"],
    parameters: tool["parameters"],
    strict: tool["strict"],
  }));

// The answer, or the reason the call failed, so an unexpected answer fails as an assertion.
const outcome = <A>(call: Effect.Effect<A, ActionFailed>) =>
  Effect.map(Effect.result(call), (result) =>
    Result.isFailure(result) ? result.failure.reason : result.success,
  );

const addTodo = {
  name: ToolName.make("acme_todo_add"),
  description: "Add a todo",
  input: { type: "object", properties: { title: { type: "string" } } },
};

// Inside a stage a hook's handlers run by plugin name, so acme/llm registers before pico/pi-providers.
const AcmeApi = Plugin.api("acme/llm", {
  actions: {
    reply: Action.define({
      description: "Send one request to Acme.",
      input: ModelsApi.actions.reply.input,
      output: ModelsApi.actions.reply.output,
    }),
  },
});
const fromAcme = replyWith([{ type: "text", text: "From Acme." }]);
const acme = Plugin.define(AcmeApi, {
  requires: [ModelsApi],
  setup: () =>
    Effect.as(
      Hooks.on(
        ModelsApi.hooks.providers,
        (registered) =>
          Effect.succeed([
            ...registered,
            {
              provider: "acme",
              ready: true,
              reply: AcmeApi.actions.reply.name,
              models: [{ model: "tiny", name: "Tiny", contextWindow: 1000, efforts: [] }],
            },
          ]),
        { stage: "extend" },
      ),
      { reply: { run: () => Effect.succeed(fromAcme) } },
    ),
});

describe("the providers pico/pi-providers registers", () => {
  it.effect(
    "leave a provider another plugin registered before them in place, and both answer",
    () =>
      Effect.gen(function* () {
        const fake = yield* fakeModel;
        const file = yield* authFile(yield* tempDir, { openai: "sk-test-0123456789" });
        const models = yield* startModels({ authFile: file }, { fakeUrl: fake.url, beside: acme });
        fake.answer([reply([{ type: "text", text: "Hello." }])]);
        const tiny: ModelRef = { provider: "acme", model: "tiny" };
        expect(yield* outcome(models.check(tiny))).toStrictEqual({ contextWindow: 1000 });
        expect(yield* outcome(models.check(gpt5))).toStrictEqual({ contextWindow: 400000 });
        const ask = (model: ModelRef) => outcome(models.reply({ model, messages: [user("Hi.")] }));
        expect(yield* ask(tiny)).toStrictEqual(fromAcme);
        expect(fake.seen).toEqual([]);
        expect(yield* ask(gpt5)).toMatchObject({
          _tag: "Reply",
          content: [{ type: "text", text: "Hello." }],
        });
        expect(fake.seen).toHaveLength(1);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "answer through pico/pi-providers/reply, and list each chat model with the name, context window and efforts pi-catalog has for it, and no other model",
    () =>
      Effect.gen(function* () {
        const providers = yield* (yield* started).models.providers;
        expect(new Set(providers.map(({ reply }) => reply))).toEqual(
          new Set(["pico/pi-providers/reply"]),
        );
        const openai = providers.find(({ provider }) => provider === "openai");
        expect(openai?.models).toContainEqual({
          model: "gpt-5",
          name: "GPT-5",
          contextWindow: 400000,
          efforts: ["minimal", "low", "medium", "high"],
        });
        expect(openai?.models.map(({ model }) => model)).not.toContain("text-embedding-3-large");
        expect(providers.map(({ provider }) => provider)).not.toContain("cursor");
      }).pipe(Effect.scoped),
  );
});

describe("pico/models/check", () => {
  it.effect(
    "answers the context window pi-catalog lists for a catalog model pico/pi-providers supports, with or without an effort it lists, and null when the catalog lists none, and refuses, naming why and sending no request, a model the catalog lacks or pico/pi-providers does not support, or an effort the model does not list",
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
          [
            { provider: "nope", model: "xx" },
            "provider nope not found: no plugin that is on registers it",
          ],
          [
            { provider: "openai", model: "gpt-0" },
            "model openai/gpt-0 not found: the provider openai does not list it",
          ],
          [
            { provider: "openai", model: "text-embedding-3-large" },
            "model openai/text-embedding-3-large not found: the provider openai does not list it",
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
    "refuses, naming why, before any request or credential read, a model the catalog lacks or pico/pi-providers does not support, or an effort the model does not list",
    () =>
      Effect.gen(function* () {
        const fake = yield* fakeModel;
        fake.answer([reply([{ type: "text", text: "Hello." }])]);
        const models = yield* startModels(
          { authFile: `${yield* tempDir}/missing/agent.db` },
          { fakeUrl: fake.url },
        );
        for (const [model, message] of [
          [
            { provider: "nope", model: "xx" },
            "provider nope not found: no plugin that is on registers it",
          ],
          [
            { provider: "openai", model: "gpt-0" },
            "model openai/gpt-0 not found: the provider openai does not list it",
          ],
          [
            { provider: "cursor", model: "claude-4-sonnet" },
            "provider cursor not found: no plugin that is on registers it",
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

  it.effect("fails with the kernel's Timeout after 10 minutes without a reply, not before", () =>
    Effect.gen(function* () {
      const { fake, models } = yield* started;
      fake.answer([hang]);
      const call = outcome(models.reply({ model: gpt5, messages: [user("Hi.")] }));
      const fiber = yield* Effect.forkChild(call);
      yield* Effect.promise(() => fake.received);
      yield* TestClock.adjust(Duration.millis(10 * 60_000 - 1));
      expect(fiber.pollUnsafe()).toBeUndefined();
      yield* TestClock.adjust(Duration.millis(1));
      expect(yield* Fiber.join(fiber)).toMatchObject({ _tag: "Timeout" });
    }).pipe(Effect.scoped),
  );

  it.effect("may take 10 minutes too when a plugin calls pico/pi-providers/reply itself", () =>
    Effect.gen(function* () {
      const { fake, models } = yield* started;
      fake.answer([hang]);
      const call = outcome(models.piReply({ model: gpt5, messages: [user("Hi.")] }));
      const fiber = yield* Effect.forkChild(call);
      yield* Effect.promise(() => fake.received);
      yield* TestClock.adjust(Duration.millis(10 * 60_000 - 1));
      expect(fiber.pollUnsafe()).toBeUndefined();
      yield* TestClock.adjust(Duration.millis(1));
      expect(yield* Fiber.join(fiber)).toMatchObject({ _tag: "Timeout" });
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
        expect(wireTools(fake.seen[0]?.body)).toEqual([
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
