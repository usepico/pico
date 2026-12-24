import { describe, expect, it } from "@effect/vitest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import { untilSleeping, warningsInto } from "@usepico/kernel/testing";
import { ActionFailed, ActionName, Kernel } from "@usepico/kernel-api";
import { ModelsApi } from "@usepico/models/api";
import {
  acme,
  acmePlugin,
  beta,
  betaPlugin,
  check,
  list,
  listReady,
  one,
  tiny,
  withModels,
} from "../test/provider.ts";

const acmeListed = [
  { provider: "acme", model: "tiny", name: "Tiny", contextWindow: 1000, efforts: [] },
  { provider: "acme", model: "deep", name: "Deep", contextWindow: null, efforts: ["low", "high"] },
];
const betaListed = [
  { provider: "beta", model: "one", name: "One", contextWindow: 2000, efforts: [] },
];

describe("pico/models/list", () => {
  it.effect.each([
    ["acme before beta", [acme], [beta], [...acmeListed, ...betaListed]],
    ["beta before acme", [beta], [acme], [...betaListed, ...acmeListed]],
  ] as const)(
    "answers every model of every provider in the order the providers are registered, with no request sent: %s",
    ([, first, second, listed]) =>
      Effect.gen(function* () {
        const plugins = [acmePlugin(first), betaPlugin(second)];
        expect(yield* withModels(plugins, list)).toStrictEqual(listed);
        expect(plugins.map(({ requests }) => requests)).toEqual([[], []]);
      }).pipe(Effect.scoped),
  );

  it.effect("answers no models when no plugin registers a provider", () =>
    Effect.gen(function* () {
      expect(yield* withModels([], list)).toStrictEqual([]);
    }).pipe(Effect.scoped),
  );

  it.effect("waits most of a minute for a provider whose handler allows itself that", () =>
    Effect.gen(function* () {
      const wait = Duration.seconds(50);
      const plugin = acmePlugin([acme], {
        beforeListing: Effect.sleep(wait),
        timeout: Duration.minutes(2),
      });
      const fiber = yield* Effect.forkChild(withModels([plugin], list));
      yield* untilSleeping(Duration.toMillis(wait));
      yield* TestClock.adjust(wait);
      expect(yield* Fiber.join(fiber)).toStrictEqual(acmeListed);
    }).pipe(Effect.scoped),
  );

  const broken = {
    beforeListing: Effect.fail(ActionFailed.failed("cannot read the list of models")),
  };
  it.effect.each([
    ["before", acmePlugin([acme]), betaPlugin([beta], broken), acmeListed],
    ["after", acmePlugin([acme], broken), betaPlugin([beta]), betaListed],
  ] as const)(
    "leaves out the provider of a handler that fails, and answers the models of one registered %s it",
    ([, first, second, listed]) =>
      Effect.gen(function* () {
        expect(yield* withModels([first, second], list)).toStrictEqual(listed);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "asks the plugins again on each call, so a handler that fails once empties one answer",
    () =>
      Effect.gen(function* () {
        let calls = 0;
        const plugin = acmePlugin([acme], {
          beforeListing: Effect.suspend(() => {
            calls += 1;
            return calls === 2 ? broken.beforeListing : Effect.void;
          }),
        });
        const answers = yield* withModels([plugin], Effect.all([list, list, list]));
        expect(answers).toStrictEqual([acmeListed, [], acmeListed]);
      }).pipe(Effect.scoped),
  );

  it.effect("answers only the models of ready providers when ready is true", () =>
    Effect.gen(function* () {
      const plugins = [acmePlugin([acme]), betaPlugin([{ ...beta, ready: false }])];
      expect(yield* withModels(plugins, Effect.all([list, listReady]))).toStrictEqual([
        [...acmeListed, ...betaListed],
        acmeListed,
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect("leaves out the providers of a handler that does not say whether one is ready", () =>
    Effect.gen(function* () {
      const { ready: _, ...unmarked } = acme;
      // A plugin on disk is JavaScript, which no compiler checked.
      const plugins = [acmePlugin([unmarked as typeof acme]), betaPlugin([beta])];
      expect(yield* withModels(plugins, Effect.all([list, listReady]))).toStrictEqual([
        betaListed,
        betaListed,
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect("refuses ready false, which could mean two things", () =>
    Effect.gen(function* () {
      const asked = Kernel.call(ModelsApi.actions.list.name, { ready: false });
      expect(yield* withModels([acmePlugin([acme])], asked)).toMatchObject({
        _tag: "Failure",
        code: "invalid",
      });
    }).pipe(Effect.scoped),
  );

  it.effect.each([
    ["the first", true, false],
    ["the second", false, true],
  ] as const)(
    "leaves out a provider two plugins register when only %s is ready, with ready true as without it",
    ([, first, second]) =>
      Effect.gen(function* () {
        const plugins = [
          acmePlugin([{ ...acme, ready: first }]),
          betaPlugin([{ ...acme, ready: second, reply: ActionName.make("beta/llm/reply") }, beta]),
        ];
        expect(yield* withModels(plugins, Effect.all([list, listReady]))).toStrictEqual([
          betaListed,
          betaListed,
        ]);
      }).pipe(Effect.scoped),
  );

  const failed =
    "the provider acme is registered 2 times, by acme/llm/reply and beta/llm/reply, so pico/models calls none of them; turn off all but one of these plugins";
  it.effect.each([
    ["alone", [list], [betaListed]],
    [
      "before check",
      [list, check(tiny), check(one)],
      [betaListed, { failed }, { contextWindow: 2000 }],
    ],
    [
      "after check",
      [check(tiny), check(one), list],
      [{ failed }, { contextWindow: 2000 }, betaListed],
    ],
  ] as const)(
    "leaves out a provider two plugins register, with one warning naming both reply actions: %s",
    ([, calls, answers]) =>
      Effect.gen(function* () {
        const warnings: Array<string> = [];
        const plugins = [
          acmePlugin([acme]),
          betaPlugin([{ ...acme, reply: ActionName.make("beta/llm/reply") }, beta]),
        ];
        const seen = yield* withModels(plugins, Effect.all(calls)).pipe(
          Effect.provide(warningsInto(warnings)),
        );
        expect(seen).toStrictEqual(answers);
        expect(warnings).toEqual([failed]);
      }).pipe(Effect.scoped),
  );
});
