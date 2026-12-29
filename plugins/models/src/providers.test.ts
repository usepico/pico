import { describe, expect, it } from "@effect/vitest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import { untilSleeping, warningsInto } from "@usepico/kernel/testing";
import { ActionFailed, ActionName } from "@usepico/kernel-api";
import { ImageHash } from "@usepico/images/api";
import { ModelsApi, ToolCallId, ToolName } from "@usepico/models/api";
import { SessionId } from "@usepico/transcript/api";
import {
  acme,
  acmePlugin,
  answered,
  ask,
  beta,
  betaPlugin,
  check,
  one,
  reply,
  type ReplyInput,
  type ReplyOutput,
  tiny,
  withModels,
} from "../test/provider.ts";

const refusals = [
  [
    { provider: "nope", model: "tiny" },
    "provider nope not found: no plugin that is on registers it",
  ],
  [
    { provider: "acme", model: "huge" },
    "model acme/huge not found: the provider acme does not list it",
  ],
  [
    { provider: "acme", model: "deep", effort: "ultra" },
    "effort ultra is not supported by acme/deep; supported efforts: low, high",
  ],
  [{ ...tiny, effort: "low" }, "acme/tiny takes no effort; write it without #low"],
] as const;

describe("pico/models' API", () => {
  it("has three actions, pico/models/check, pico/models/list and pico/models/reply", () => {
    expect(Object.values(ModelsApi.actions).map(({ name }) => name)).toEqual([
      "pico/models/check",
      "pico/models/list",
      "pico/models/reply",
    ]);
  });
});

describe("a provider a plugin registers", () => {
  it.effect("has its models checked against what it lists, with no request sent", () =>
    Effect.gen(function* () {
      const plugin = acmePlugin([acme]);
      const seen = yield* withModels(
        [plugin],
        Effect.forEach(
          [
            tiny,
            { provider: "acme", model: "deep" },
            { provider: "acme", model: "deep", effort: "high" },
            ...refusals.map(([model]) => model),
          ],
          check,
        ),
      );
      expect(seen).toStrictEqual([
        { contextWindow: 1000 },
        { contextWindow: null },
        { contextWindow: null },
        ...refusals.map(([, failed]) => ({ failed })),
      ]);
      expect(plugin.requests).toEqual([]);
    }).pipe(Effect.scoped),
  );

  it.effect("gets no request for a model check refuses, and reply fails with check's message", () =>
    Effect.gen(function* () {
      const plugin = acmePlugin([acme]);
      const seen = yield* withModels(
        [plugin],
        Effect.forEach(refusals, ([model]) => reply(ask(model))),
      );
      expect(seen).toStrictEqual(refusals.map(([, failed]) => ({ failed })));
      expect(plugin.requests).toEqual([]);
    }).pipe(Effect.scoped),
  );

  it.effect.each([
    ["a reply", answered],
    [
      "a transient error",
      { _tag: "Error", model: tiny, error: { _tag: "Transient", message: "busy", after: 1500 } },
    ],
    [
      "an overflow",
      { _tag: "Error", model: tiny, error: { _tag: "Overflow", message: "too long" } },
    ],
    [
      "a rejection",
      { _tag: "Error", model: tiny, error: { _tag: "Rejected", message: "no", status: 401 } },
    ],
  ] as ReadonlyArray<readonly [string, ReplyOutput]>)(
    "gets one request with every field the caller gave, and its action's answer is the caller's: %s",
    ([, answer]) =>
      Effect.gen(function* () {
        const request: ReplyInput = {
          model: { provider: "acme", model: "deep", effort: "high" },
          system: ["You are a test.", "Be brief."],
          tools: [
            {
              name: ToolName.make("acme_echo"),
              description: "Echo the input.",
              input: { type: "object" },
            },
          ],
          messages: [
            {
              role: "user",
              parts: [
                { type: "text", text: "Echo this." },
                {
                  type: "image",
                  session: SessionId.make("01KDVDNA006WS0A7AS7VS1T4TR"),
                  hash: ImageHash.make("0f".repeat(32)),
                  mime: "image/png",
                  width: 40,
                  height: 30,
                },
              ],
            },
            {
              role: "assistant",
              model: tiny,
              parts: [
                {
                  type: "call",
                  id: ToolCallId.make("call_1"),
                  name: ToolName.make("acme_echo"),
                  input: { value: 1 },
                },
              ],
              native: { signature: "sig-1" },
            },
            {
              role: "result",
              call: ToolCallId.make("call_1"),
              failed: true,
              parts: [{ type: "text", text: "1" }],
            },
          ],
          cacheKey: "01KDVDNA006WS0A7AS7VS1T4TR",
        };
        const plugin = acmePlugin([acme], { run: () => Effect.succeed(answer) });
        expect(yield* withModels([plugin], reply(request))).toStrictEqual(answer);
        expect(plugin.requests).toStrictEqual([request]);
      }).pipe(Effect.scoped),
  );

  it.effect.each([
    ["the 4 counts only", { input: 3, output: 4, cacheRead: 5, cacheWrite: 6 }],
    ["a cost", { input: 3, output: 4, cacheRead: 5, cacheWrite: 6, cost: 0.0125 }],
  ] as const)("answers the usage it was given: %s", ([, usage]) =>
    Effect.gen(function* () {
      const plugin = acmePlugin([acme], { run: () => Effect.succeed({ ...answered, usage }) });
      expect(yield* withModels([plugin], reply(ask(tiny)))).toStrictEqual({ ...answered, usage });
    }).pipe(Effect.scoped),
  );

  it.effect(
    "has as long as pico/models/reply to answer, though its action declares no timeout",
    () =>
      Effect.gen(function* () {
        const wait = Duration.minutes(9);
        const plugin = acmePlugin([acme], {
          run: () => Effect.as(Effect.sleep(wait), answered),
        });
        const fiber = yield* Effect.forkChild(withModels([plugin], reply(ask(tiny))));
        yield* untilSleeping(Duration.toMillis(wait));
        yield* TestClock.adjust(wait);
        expect(yield* Fiber.join(fiber)).toStrictEqual(answered);
      }).pipe(Effect.scoped),
  );

  it.effect("is waited for by check for most of a minute when its handler allows itself that", () =>
    Effect.gen(function* () {
      const wait = Duration.seconds(50);
      const plugin = acmePlugin([acme], {
        beforeListing: Effect.sleep(wait),
        timeout: Duration.minutes(2),
      });
      const fiber = yield* Effect.forkChild(withModels([plugin], check(tiny)));
      yield* untilSleeping(Duration.toMillis(wait));
      yield* TestClock.adjust(wait);
      expect(yield* Fiber.join(fiber)).toStrictEqual({ contextWindow: 1000 });
    }).pipe(Effect.scoped),
  );

  it.effect(
    "fails reply with the message its action fails with, or that no plugin defines it",
    () =>
      Effect.gen(function* () {
        const failing = acmePlugin([acme], {
          run: () => Effect.fail(ActionFailed.failed("acme is out of paper")),
        });
        expect(yield* withModels([failing], reply(ask(tiny)))).toStrictEqual({
          failed: "acme is out of paper",
        });
        const missing = acmePlugin([{ ...acme, reply: ActionName.make("acme/llm/answer") }]);
        expect(yield* withModels([missing], reply(ask(tiny)))).toStrictEqual({
          failed: "action acme/llm/answer not found: no plugin that is on defines it",
        });
      }).pipe(Effect.scoped),
  );

  it.effect("is checked and gets its requests though it is not ready", () =>
    Effect.gen(function* () {
      const plugin = acmePlugin([{ ...acme, ready: false }]);
      const seen = yield* withModels([plugin], Effect.all([check(tiny), reply(ask(tiny))]));
      expect(seen).toStrictEqual([{ contextWindow: 1000 }, answered]);
      expect(plugin.requests).toStrictEqual([ask(tiny)]);
    }).pipe(Effect.scoped),
  );

  it.effect("fails reply, naming its action, when the action answers something else", () =>
    Effect.gen(function* () {
      const plugin = acmePlugin([{ ...acme, reply: ActionName.make("acme/llm/garble") }]);
      expect(yield* withModels([plugin], reply(ask(tiny)))).toMatchObject({
        failed: expect.stringMatching(/^acme\/llm\/garble answered an output that does not match/u),
      });
    }).pipe(Effect.scoped),
  );
});

describe("a provider whose handler does not list it", () => {
  const timeout = Duration.seconds(20);
  const calls = [check(tiny), check(one), reply(ask(one))] as const;
  const eachTimesOut = Effect.replicateEffect(
    Effect.andThen(untilSleeping(Duration.toMillis(timeout)), TestClock.adjust(timeout)),
    calls.length,
  );
  it.effect.each([
    ["fails", Effect.fail(ActionFailed.failed("acme cannot read its list")), Effect.void],
    ["runs past its timeout", Effect.never, eachTimesOut],
  ] as const)(
    "is not found when the handler %s, and other providers still answer",
    ([, beforeListing, elapse]) =>
      Effect.gen(function* () {
        const broken = acmePlugin([acme], { beforeListing, timeout });
        const healthy = betaPlugin([beta]);
        const fiber = yield* Effect.forkChild(withModels([broken, healthy], Effect.all(calls)));
        yield* elapse;
        expect(yield* Fiber.join(fiber)).toStrictEqual([
          { failed: "provider acme not found: no plugin that is on registers it" },
          { contextWindow: 2000 },
          answered,
        ]);
        expect(healthy.requests).toStrictEqual([ask(one)]);
      }).pipe(Effect.scoped),
  );
});

describe("a provider two plugins register", () => {
  it.effect(
    "is refused by check and reply, naming both reply actions, with one warning, and other providers still answer",
    () =>
      Effect.gen(function* () {
        const first = acmePlugin([acme]);
        const second = betaPlugin([{ ...acme, reply: ActionName.make("beta/llm/reply") }, beta]);
        const warnings: Array<string> = [];
        const seen = yield* withModels(
          [first, second],
          Effect.all([check(tiny), reply(ask(tiny)), check(one), reply(ask(one))]),
        ).pipe(Effect.provide(warningsInto(warnings)));
        const failed =
          "the provider acme is registered 2 times, by acme/llm/reply and beta/llm/reply, so pico/models calls none of them; turn off all but one of these plugins";
        expect(seen).toStrictEqual([{ failed }, { failed }, { contextWindow: 2000 }, answered]);
        expect(warnings).toEqual([failed]);
        expect(first.requests).toEqual([]);
        expect(second.requests).toStrictEqual([ask(one)]);
      }).pipe(Effect.scoped),
  );
});
