import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { paired, pairClient } from "../test/pico.ts";
import { ProbeApi } from "../test/probe.ts";

const { noise, zeros } = ProbeApi.actions;

describe("a device that reaches pico through the relay", { timeout: 60_000 }, () => {
  it.effect("gets two answers of 40 MiB, which pico writes in one turn, whole", () =>
    Effect.gen(function* () {
      const { pico } = yield* paired;
      const device = yield* pairClient(yield* pico.link);
      const answers = yield* Effect.all(
        [1, 2].map(() => device.call(noise.name, { bytes: 40 * 1024 * 1024 })),
        { concurrency: 2 },
      );
      const whole = answers.map(
        (answer) => answer._tag === "Success" && pico.probe.texts.includes(String(answer.output)),
      );
      expect(whole).toStrictEqual([true, true]);
    }).pipe(Effect.scoped),
  );

  it.effect("gets an answer of 60 MiB, which the channel allows, whole", () =>
    Effect.gen(function* () {
      const { pico } = yield* paired;
      const device = yield* pairClient(yield* pico.link);
      const length = 60 * 1024 * 1024;
      const large = yield* device.call(zeros.name, { length });
      expect(large._tag === "Success" && large.output === "0".repeat(length)).toBe(true);
    }).pipe(Effect.scoped),
  );
});
