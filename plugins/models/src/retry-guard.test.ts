import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import type { ModelRef } from "@pico/plugin-api";
import {
  type Answer,
  deadUrl,
  droppingServer,
  failsMidReply,
  fakeModel,
  hang,
  malformed,
  openAfter,
  redirectTo,
  reply,
  status,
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
const apis = [
  ["anthropic-messages", opusRef],
  ["openai-responses", lunaRef],
] as const;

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
) =>
  Effect.gen(function* () {
    const fake = yield* fakeModel;
    fake.answer(answers);
    const sent: Array<string> = [];
    const url =
      at === "dead" ? yield* deadUrl : at === "dropping" ? (yield* droppingServer).url : fake.url;
    const dir = yield* tempDir;
    const file = yield* authFile(dir, { "github-copilot": copilotKey });
    const models = yield* startModels(
      { authFile: file, roles: { main: "github-copilot/claude-opus-5.5#high" } },
      { fetch: redirectTo(url, sent) },
    );
    const result = yield* models.call(contextOf(ref, [userText(1, "Hi.")]));
    return { result, sent: sent.length, served: fake.seen.length };
  }).pipe(Effect.scoped);

describe("one provider call sends one model request", () => {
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
