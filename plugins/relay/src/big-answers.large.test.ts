import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { paired, pairClient } from "../test/pico.ts";
import { ProbeApi } from "../test/probe.ts";

const { noise, zeros } = ProbeApi.actions;

describe("a device that reaches pico through the relay", { timeout: 60_000 }, () => {
  it.effect(
    "gets an answer of 40 MiB whole, over the 16 MiB Bun's websocket takes by default",
    () =>
      Effect.gen(function* () {
        const { pico } = yield* paired;
        const device = yield* pairClient(yield* pico.link);
        const large = yield* device.call(noise.name, { bytes: 40 * 1024 * 1024 });
        expect(large._tag === "Success" && large.output === pico.probe.texts[0]).toBe(true);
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
