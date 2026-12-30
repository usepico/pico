import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import { holdingHashes } from "../test/hashes.ts";
import {
  booted,
  idleDevice,
  pairAndLeave,
  pairClient,
  rejection,
  resume,
  resumeClient,
} from "../test/pico.ts";
import { ProbeApi } from "../test/probe.ts";
import { settled, until } from "../test/time.ts";

const { echo } = ProbeApi.actions;
const cap = 32;

describe("devices that connect and never finish the handshake", { timeout: 20_000 }, () => {
  it.effect(
    "hold 32 connections at most, the oldest making room for the newest, while a paired device keeps working and another gets in",
    () =>
      Effect.gen(function* () {
        const { pico } = yield* booted;
        const link = yield* pico.link;
        const phone = yield* pairClient(pico, link);
        const works = Effect.map(phone.call(echo.name, { text: "hi" }), ({ _tag }) => _tag);
        const idle: Array<{
          readonly closed: () => boolean;
          readonly code: () => number | undefined;
        }> = [];
        for (let dialed = 1; dialed <= cap + 8; dialed++) {
          idle.push(yield* idleDevice(pico));
          yield* until(
            () => idle.filter(({ closed }) => closed()).length === Math.max(0, dialed - cap),
          );
        }
        expect(idle.map(({ closed }) => closed())).toStrictEqual([
          ...Array.from({ length: 8 }, () => true),
          ...Array.from({ length: cap }, () => false),
        ]);
        // Ended with no close frame, so that a transport can tell it from an end that pico/devices meant.
        expect(idle.slice(0, 8).map(({ code }) => code())).toStrictEqual(Array(8).fill(1006));
        expect(yield* works).toBe("Success");
        const again = yield* resumeClient(pico, link, phone.credential);
        expect((yield* again.call(echo.name, { text: "hi" }))._tag).toBe("Success");
        yield* TestClock.adjust("15 seconds");
        yield* until(() => idle.every(({ closed }) => closed()));
        // The one that the connection of the first device's second connection made room for, and those that ran out of time.
        expect(idle[8]?.code()).toBe(1006);
        expect(idle.slice(9).map(({ code }) => code())).toStrictEqual(Array(31).fill(1000));
        yield* pairClient(pico, yield* pico.link, "late");
        expect(yield* works).toBe("Success");
      }).pipe(Effect.scoped),
  );

  it.effect("and devices whose credential is still being checked share the 32 connections", () =>
    Effect.gen(function* () {
      const { pico } = yield* booted;
      const link = yield* pico.link;
      const credential = yield* pairAndLeave(pico, link);
      const gate = yield* holdingHashes;
      const phones: Array<Fiber.Fiber<unknown, unknown>> = [];
      for (let dialed = 1; dialed <= cap + 1; dialed++) {
        const wrong = { ...credential, token: "wrong" };
        phones.push(yield* Effect.forkChild(rejection(resume(pico, link, wrong))));
        yield* until(() => gate.held() === dialed);
      }
      const [oldest, ...others] = phones;
      expect(oldest !== undefined && (yield* Fiber.join(oldest))).toBe("HandshakeFailed");
      yield* settled;
      yield* gate.open;
      for (const phone of others) expect(yield* Fiber.join(phone)).toBe("unknown");
    }).pipe(Effect.scoped),
  );
});
