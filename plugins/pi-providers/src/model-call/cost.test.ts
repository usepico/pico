import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import type { ModelRef } from "@usepico/models/api";
import { reply } from "../../test/fake-model.ts";
import { request, user } from "../../test/models.ts";
import { afterCall, reply1, signedCall, started } from "../../test/provider.ts";

const sonnetRef: ModelRef = { provider: "github-copilot", model: "claude-sonnet-5.5" };
const unpricedRef: ModelRef = { provider: "github-copilot", model: "gpt-5" };

const textOf = (body: unknown) => JSON.stringify(body);

describe("the cost of a reply from the pico/pi-providers provider", () => {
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
      expect(textOf(fake.seen[1]?.body)).not.toMatch(/cost/iu);
    }).pipe(Effect.scoped),
  );
});
