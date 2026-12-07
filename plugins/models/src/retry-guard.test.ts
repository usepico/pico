import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { getBundledModels, getBundledProviders } from "@oh-my-pi/pi-catalog/models";
import * as Fiber from "effect/Fiber";
import type { ModelRef } from "@pico/plugin-api";
import {
  type Answer,
  deadUrl,
  devin,
  droppingServer,
  empty,
  failsMidReply,
  failsMidReplyForGood,
  fakeModel,
  hang,
  malformed,
  ndjson,
  openAfter,
  redirectTo,
  reply,
  status,
} from "../test/fake-model.ts";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { Models } from "@pico/plugin-models/api";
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
const apis = [
  ["anthropic-messages", opusRef],
  ["openai-responses", lunaRef],
] as const;

// One model of each api pico/models supports, from a provider that sends with an api key alone.
const everyApi: ReadonlyArray<readonly [string, ModelRef]> = [
  ["anthropic-messages", opusRef],
  ["openai-responses", lunaRef],
  ["openai-completions", { provider: "deepseek", model: "deepseek-v4-flash" }],
  ["openai-codex-responses", { provider: "openai-codex", model: "gpt-5.6-luna" }],
  ["azure-openai-responses", { provider: "azure", model: "codex-mini" }],
  [
    "bedrock-converse-stream",
    { provider: "amazon-bedrock", model: "anthropic.claude-3-5-haiku-20241022-v1:0" },
  ],
  ["google-generative-ai", { provider: "google", model: "gemini-2.5-flash" }],
  ["google-vertex", { provider: "google-vertex", model: "gemini-3-flash-preview" }],
  ["ollama-chat", { provider: "ollama-cloud", model: "beam" }],
  ["openrouter", { provider: "openrouter", model: "aion-labs/aion-2.0" }],
  ["devin-agent", { provider: "devin", model: "swe-1-6" }],
];

// pi-ai finds an Azure deployment only through the environment.
const azureBase = Effect.acquireRelease(
  Effect.sync(() => {
    const before = Bun.env.AZURE_OPENAI_BASE_URL;
    Bun.env.AZURE_OPENAI_BASE_URL = "https://pico-test.openai.azure.com/openai/v1";
    return before;
  }),
  (before) =>
    Effect.sync(() => {
      if (before === undefined) delete Bun.env.AZURE_OPENAI_BASE_URL;
      else Bun.env.AZURE_OPENAI_BASE_URL = before;
    }),
);

const boom = JSON.stringify({ error: { type: "api_error", message: "boom" } });
const tooLong = JSON.stringify({
  error: {
    type: "invalid_request_error",
    message: "prompt is too long: 250000 tokens > 200000 maximum",
  },
});
const badCredentials = JSON.stringify({ error: { message: "bad credentials" } });
const badField = JSON.stringify({ error: { type: "invalid_request_error", message: "bad field" } });

// Calls the model once through a seam that counts each request pi-ai sends.
const once = (
  ref: ModelRef,
  answers: ReadonlyArray<Answer>,
  at: "fake" | "dead" | "dropping" = "fake",
  keys: ReadonlyArray<string> = ["key-1"],
) =>
  Effect.gen(function* () {
    const fake = yield* fakeModel;
    fake.answer(answers);
    const sent: Array<string> = [];
    const url =
      at === "dead" ? yield* deadUrl : at === "dropping" ? (yield* droppingServer).url : fake.url;
    const dir = yield* tempDir;
    const file = yield* authFile(dir, {
      "github-copilot": copilotKey,
      [ref.provider]: ref.provider === "github-copilot" ? copilotKey : keys,
    });
    const models = yield* startModels(
      { authFile: file, roles: { main: "github-copilot/claude-opus-5.5#high" } },
      { fetch: redirectTo(url, sent) },
    );
    const result = yield* models.call(contextOf(ref, [userText(1, "Hi.")]));
    return { result, sent: sent.length, served: fake.seen.length };
  }).pipe(Effect.scoped);

describe("one provider call sends one model request", () => {
  it.effect("covers every api of the models pico/models supports", () =>
    Effect.gen(function* () {
      const models = getBundledProviders().flatMap((provider) =>
        getBundledModels(provider).map((model) => ({ provider, model })),
      );
      const decoded = yield* Effect.forEach(models, ({ provider, model }) =>
        Effect.map(
          Effect.result(
            Schema.decodeUnknownEffect(Models.actions.select.input)({
              model: `${provider}/${model.id}`,
            }),
          ),
          (result) => (Result.isSuccess(result) ? [model.api] : []),
        ),
      );
      expect(new Set(everyApi.map(([api]) => api))).toEqual(new Set(decoded.flat()));
    }),
  );

  it.effect.each(everyApi)("%s: a 503 is transient after one request", ([, ref]) =>
    Effect.gen(function* () {
      yield* azureBase;
      const { result, sent } = yield* once(ref, [
        status(503, {}, boom),
        reply([{ type: "text", text: "late" }]),
      ]);
      expect(sent).toBe(1);
      expect(result).toMatchObject({ _tag: "Error", error: { _tag: "Transient" } });
    }).pipe(Effect.scoped),
  );

  it.effect.each(everyApi)("%s: a refused connection is transient after one attempt", ([, ref]) =>
    Effect.gen(function* () {
      yield* azureBase;
      const { result, sent } = yield* once(ref, [], "dead");
      expect(sent).toBe(1);
      expect(result).toMatchObject({ _tag: "Error", error: { _tag: "Transient" } });
    }).pipe(Effect.scoped),
  );

  it.effect(
    "openai-codex-responses: a 503 that a 401 would follow stays the call's failure, with its wait",
    () =>
      Effect.gen(function* () {
        const { result, sent } = yield* once({ provider: "openai-codex", model: "gpt-5.6-luna" }, [
          status(503, { "retry-after": "7" }, boom),
          status(401, {}, badCredentials),
        ]);
        expect(sent).toBe(1);
        expect(result).toMatchObject({
          _tag: "Error",
          error: { _tag: "Transient", after: 7000 },
        });
      }),
  );

  it.effect.each(apis)(
    "%s: a 500 is transient, in pi-ai's own words, after one request",
    ([api, ref]) =>
      Effect.gen(function* () {
        const { result, sent } = yield* once(ref, [
          status(500, {}, boom),
          reply([{ type: "text", text: "late" }]),
        ]);
        expect(sent).toBe(1);
        expect(result).toEqual({
          _tag: "Error",
          error: {
            _tag: "Transient",
            message: api === "anthropic-messages" ? `500 ${boom}` : "500 boom (type=api_error)",
          },
        });
      }),
  );

  it.effect.each(apis)("%s: a 529 is transient after one request", ([, ref]) =>
    Effect.gen(function* () {
      const { result, sent } = yield* once(ref, [
        status(529, {}, boom),
        reply([{ type: "text", text: "late" }]),
      ]);
      expect(sent).toBe(1);
      expect(result).toMatchObject({ _tag: "Error", error: { _tag: "Transient" } });
    }),
  );

  it.effect.each(apis)(
    "%s: a 429 waits as long as retry-after says, after one request",
    ([, ref]) =>
      Effect.gen(function* () {
        const { result, sent } = yield* once(ref, [
          status(429, { "retry-after": "7" }, boom),
          reply([{ type: "text", text: "late" }]),
        ]);
        expect(sent).toBe(1);
        expect(result).toMatchObject({ _tag: "Error", error: { _tag: "Transient", after: 7000 } });
      }),
  );

  it.effect.each(apis)(
    "%s: a 429 that asks for more than a minute is refused, naming the wait",
    ([, ref]) =>
      Effect.gen(function* () {
        const { result, sent } = yield* once(ref, [status(429, { "retry-after": "120" }, boom)]);
        expect(sent).toBe(1);
        expect(result).toMatchObject({ _tag: "Error", error: { _tag: "Rejected", status: 429 } });
        if (result._tag !== "Error") return;
        expect(result.error.message).toContain(
          "(the provider asks to wait 2m before the next try; pico retries only after waits up to 1m)",
        );
      }),
  );

  it.effect.each(apis)("%s: a refused connection is transient after one attempt", ([, ref]) =>
    Effect.gen(function* () {
      const { result, sent } = yield* once(ref, [], "dead");
      expect(sent).toBe(1);
      expect(result).toMatchObject({ _tag: "Error", error: { _tag: "Transient" } });
      if (result._tag !== "Error") return;
      expect(result.error.message).toMatch(/^cannot reach api\.githubcopilot\.com: /u);
    }),
  );

  it.effect.each(apis)(
    "%s: a connection dropped mid-reply is transient after one request",
    ([, ref]) =>
      Effect.gen(function* () {
        const { result, sent } = yield* once(ref, [], "dropping");
        expect(sent).toBe(1);
        expect(result).toMatchObject({ _tag: "Error", error: { _tag: "Transient" } });
        if (result._tag !== "Error") return;
        expect(result.error.message).toMatch(
          /^the connection to api\.githubcopilot\.com closed before the reply ended: /u,
        );
      }),
  );

  it.effect.each(apis)(
    "%s: a reply that cannot be read is transient after one request",
    ([, ref]) =>
      Effect.gen(function* () {
        const { result, sent } = yield* once(ref, [
          malformed,
          reply([{ type: "text", text: "late" }]),
        ]);
        expect(sent).toBe(1);
        expect(result).toEqual({
          _tag: "Error",
          error: {
            _tag: "Transient",
            message: "the reply from api.githubcopilot.com could not be read",
          },
        });
      }),
  );

  it.effect.each(apis)(
    "%s: a reply that fails mid-stream is transient after one request",
    ([, ref]) =>
      Effect.gen(function* () {
        const { result, sent } = yield* once(ref, [
          failsMidReply,
          reply([{ type: "text", text: "late" }]),
        ]);
        expect(sent).toBe(1);
        expect(result).toEqual({
          _tag: "Error",
          error: {
            _tag: "Transient",
            message: "the reply from api.githubcopilot.com failed: Overloaded",
          },
        });
      }),
  );

  it.effect.each(apis)(
    "%s: a reply that fails mid-stream for good is rejected after one request",
    ([, ref]) =>
      Effect.gen(function* () {
        const { result, sent } = yield* once(ref, [
          failsMidReplyForGood,
          reply([{ type: "text", text: "late" }]),
        ]);
        expect(sent).toBe(1);
        expect(result).toMatchObject({ _tag: "Error", error: { _tag: "Rejected" } });
      }),
  );

  it.effect.each(apis)("%s: an empty reply is transient after one request", ([, ref]) =>
    Effect.gen(function* () {
      const { result, sent } = yield* once(ref, [empty, reply([{ type: "text", text: "late" }])]);
      expect(sent).toBe(1);
      expect(result).toEqual({
        _tag: "Error",
        error: {
          _tag: "Transient",
          message: "the reply from api.githubcopilot.com failed before it was complete",
        },
      });
    }),
  );

  it.effect.each(apis)(
    "%s: a 409 is transient and waits as long as retry-after says, after one request",
    ([, ref]) =>
      Effect.gen(function* () {
        const { result, sent } = yield* once(ref, [
          status(409, { "retry-after": "7" }, boom),
          reply([{ type: "text", text: "late" }]),
        ]);
        expect(sent).toBe(1);
        expect(result).toMatchObject({
          _tag: "Error",
          error: { _tag: "Transient", after: 7000 },
        });
      }),
  );

  it.effect(
    "ollama-chat: a reply that reports a usage limit inside its stream is transient after one request, though another key could take it",
    () =>
      Effect.gen(function* () {
        const { result, sent } = yield* once(
          { provider: "ollama-cloud", model: "beam" },
          [
            ndjson({ error: "429 usage limit reached" }),
            ndjson(
              { model: "beam", message: { role: "assistant", content: "late" }, done: false },
              { model: "beam", message: { role: "assistant", content: "" }, done: true },
            ),
          ],
          "fake",
          ["key-1", "key-2"],
        );
        expect(sent).toBe(1);
        expect(result).toMatchObject({ _tag: "Error", error: { _tag: "Transient" } });
      }),
  );

  it.effect.each(apis)("%s: a prompt over the context window is an overflow", ([, ref]) =>
    Effect.gen(function* () {
      const { result, sent } = yield* once(ref, [status(400, {}, tooLong)]);
      expect(sent).toBe(1);
      expect(result).toMatchObject({ _tag: "Error", error: { _tag: "Overflow" } });
    }),
  );

  it.effect.each(apis)("%s: another 400 is rejected with its status", ([, ref]) =>
    Effect.gen(function* () {
      const { result, sent } = yield* once(ref, [status(400, {}, badField)]);
      expect(sent).toBe(1);
      expect(result).toMatchObject({ _tag: "Error", error: { _tag: "Rejected", status: 400 } });
    }),
  );
});

describe("a provider call", () => {
  it.effect("answers a reply whose connection stays open after its last event", () =>
    Effect.gen(function* () {
      const { result, sent } = yield* once(lunaRef, [
        openAfter([{ type: "text", text: "Hello." }]),
      ]);
      expect(sent).toBe(1);
      expect(result).toMatchObject({ _tag: "Reply", content: [{ type: "text", text: "Hello." }] });
    }),
  );

  it.effect(
    "sends a request again after a 401, with the next credential, and answers its reply",
    () =>
      Effect.gen(function* () {
        const fake = yield* fakeModel;
        fake.answer([status(401, {}, badCredentials), reply([{ type: "text", text: "Hello." }])]);
        const file = yield* authFile(yield* tempDir, {
          "github-copilot": [`${copilotKey};first`, `${copilotKey};second`],
        });
        const models = yield* startModels(
          { authFile: file, roles: { main: "github-copilot/claude-opus-5.5#high" } },
          { fakeUrl: fake.url },
        );
        expect(yield* models.call(contextOf(opusRef, [userText(1, "Hi.")]))).toMatchObject({
          _tag: "Reply",
          content: [{ type: "text", text: "Hello." }],
        });
        const keys = fake.seen.map(({ headers }) => headers.get("authorization"));
        expect(keys).toHaveLength(2);
        expect(new Set(keys).size).toBe(2);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "devin-agent: logs in again and sends with the next key after a 401, though the call's first login had a 2xx reply",
    () =>
      Effect.gen(function* () {
        const fake = yield* fakeModel;
        fake.answer([
          devin("eyJhbGciOiJub25lIn0.eyJzdWIiOiJ0ZXN0In0.c2ln", () =>
            status(
              401,
              {},
              JSON.stringify({ code: "unauthenticated", message: "bad key" }),
            )(new Request("http://unused")),
          ),
        ]);
        const file = yield* authFile(yield* tempDir, {
          "github-copilot": copilotKey,
          devin: ["devin-key-1", "devin-key-2"],
        });
        const models = yield* startModels(
          { authFile: file, roles: { main: "github-copilot/claude-opus-5.5#high" } },
          { fakeUrl: fake.url },
        );
        const result = yield* models.call(
          contextOf({ provider: "devin", model: "swe-1-6" }, [userText(1, "Hi.")]),
        );
        expect(fake.seen.map(({ path }) => path.split("/").at(-1))).toEqual([
          "GetUserJwt",
          "GetChatMessage",
          "GetUserJwt",
          "GetChatMessage",
        ]);
        expect(result).toMatchObject({ _tag: "Error", error: { _tag: "Rejected", status: 401 } });
      }).pipe(Effect.scoped),
  );

  it.effect("stops its request when it is interrupted, and answers nothing", () =>
    Effect.gen(function* () {
      const fake = yield* fakeModel;
      fake.answer([hang]);
      const dir = yield* tempDir;
      const file = yield* authFile(dir, { "github-copilot": copilotKey });
      const models = yield* startModels(
        { authFile: file, roles: { main: "github-copilot/claude-opus-5.5#high" } },
        { fakeUrl: fake.url },
      );
      const fiber = yield* Effect.forkChild(models.call(contextOf(opusRef, [userText(1, "Hi.")])));
      yield* Effect.promise(() => fake.received);
      const exit = yield* Fiber.interrupt(fiber).pipe(Effect.andThen(Fiber.await(fiber)));
      yield* Effect.promise(() => fake.closed);
      expect(Exit.hasInterrupts(exit)).toBe(true);
      expect(fake.seen).toHaveLength(1);
    }).pipe(Effect.scoped),
  );
});
