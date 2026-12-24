import { describe, expect, it } from "@effect/vitest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { countingDials } from "../test/dials.ts";
import { holdingHashes } from "../test/hashes.ts";
import { pair, paired, pairClient, rejection, resume, resumeClient } from "../test/pico.ts";
import { ProbeApi } from "../test/probe.ts";
import { idlePhone } from "../test/raw-phone.ts";
import { elapse, settled, until } from "../test/time.ts";

const { echo } = ProbeApi.actions;
const cap = 32;

describe("phones that dial and never finish the handshake", { timeout: 20_000 }, () => {
  it.effect(
    "hold 32 connections at most, the oldest making room for the newest, while a paired phone keeps working and another gets in",
    () =>
      Effect.gen(function* () {
        const { pico, proxy } = yield* paired;
        const link = yield* pico.link;
        const phone = yield* pairClient(link);
        const works = Effect.map(phone.call(echo.name, { text: "hi" }), ({ _tag }) => _tag);
        const idle: Array<{ readonly closed: () => boolean }> = [];
        for (let dialed = 1; dialed <= cap + 8; dialed++) {
          idle.push(yield* idlePhone(link));
          yield* until(() => proxy.links("server").length === 1 + dialed);
          yield* until(() => proxy.open("server").length === 1 + Math.min(dialed, cap));
          yield* until(
            () => idle.filter(({ closed }) => closed()).length === Math.max(0, dialed - cap),
          );
        }
        expect(idle.map(({ closed }) => closed())).toStrictEqual([
          ...Array.from({ length: 8 }, () => true),
          ...Array.from({ length: cap }, () => false),
        ]);
        expect(yield* works).toBe("Success");
        const again = yield* resumeClient(link, phone.credential);
        expect((yield* again.call(echo.name, { text: "hi" }))._tag).toBe("Success");
        yield* elapse(Duration.seconds(15));
        expect(proxy.open("server")).toHaveLength(2);
        yield* pairClient(yield* pico.link, "late");
        expect(yield* works).toBe("Success");
      }).pipe(Effect.scoped),
  );

  it.effect.each([
    { when: "at the same moment", controls: 1 },
    {
      when: "while it is lost",
      controls: 2,
    },
  ])(
    "hold 32 at every moment and never cost pico its connection to the relay when 100 come $when, so a paired phone gets in",
    ({ controls }) =>
      Effect.gen(function* () {
        const { pico, proxy } = yield* paired;
        const link = yield* pico.link;
        const { credential } = yield* pair(link);
        if (controls === 2) {
          for (const control of proxy.open("control")) yield* control.drop;
          yield* until(() => proxy.open("control").length === 0);
        }
        const dials = yield* countingDials;
        const idle = yield* Effect.replicateEffect(idlePhone(link), 100, {
          concurrency: "unbounded",
        });
        yield* elapse(Duration.seconds(1));
        yield* until(() => proxy.open("control").length === 1);
        yield* until(() => proxy.links("server").length === 101);
        yield* until(() => idle.filter(({ closed }) => !closed()).length === cap);
        expect(dials.most()).toBe(cap);
        yield* elapse(Duration.seconds(20));
        expect(proxy.links("control")).toHaveLength(controls);
        expect(proxy.open("control")).toHaveLength(1);
        const phone = yield* resumeClient(link, credential);
        expect((yield* phone.call(echo.name, { text: "hi" }))._tag).toBe("Success");
      }).pipe(Effect.scoped),
  );

  it.effect("are dialed 16 at a time", () =>
    Effect.gen(function* () {
      const { pico, proxy } = yield* paired;
      yield* proxy.holdServer;
      yield* Effect.replicateEffect(idlePhone(yield* pico.link), 40, { concurrency: "unbounded" });
      yield* until(() => proxy.links("server").length === 16);
      yield* settled;
      expect(proxy.links("server")).toHaveLength(16);
      yield* proxy.letServerThrough;
      yield* until(() => proxy.links("server").length === 40);
    }).pipe(Effect.scoped),
  );

  it.effect("make no room for newer ones while pico still dials them", () =>
    Effect.gen(function* () {
      const { pico, proxy } = yield* paired;
      const link = yield* pico.link;
      yield* proxy.holdServer;
      const slow = yield* idlePhone(link);
      yield* until(() => proxy.links("server").length === 1);
      yield* proxy.letNewServerThrough;
      const idle = yield* Effect.replicateEffect(idlePhone(link), cap + 8, {
        concurrency: "unbounded",
      });
      yield* until(() => idle.filter(({ closed }) => closed()).length === 9);
      expect(proxy.links("server")[0]?.open()).toBe(true);
      yield* proxy.letServerThrough;
      yield* settled;
      expect(slow.closed()).toBe(false);
      expect(proxy.open("server")).toHaveLength(cap);
    }).pipe(Effect.scoped),
  );

  it.effect("and phones whose credential is still being checked share the 32 connections", () =>
    Effect.gen(function* () {
      const { pico, proxy } = yield* paired;
      const link = yield* pico.link;
      const { credential } = yield* Effect.scoped(pair(link));
      yield* until(() => proxy.open("server").length === 0);
      const gate = yield* holdingHashes;
      const phones: Array<Fiber.Fiber<unknown, unknown>> = [];
      for (let dialed = 1; dialed <= cap + 1; dialed++) {
        const wrong = { ...credential, token: "wrong" };
        phones.push(yield* Effect.forkChild(rejection(resume(link, wrong))));
        yield* until(() => gate.held() === dialed);
      }
      const [oldest, ...others] = phones;
      expect(oldest !== undefined && (yield* Fiber.join(oldest))).toBe("HandshakeFailed");
      yield* until(() => proxy.open("server").length === cap);
      yield* gate.open;
      for (const phone of others) expect(yield* Fiber.join(phone)).toBe("unknown");
    }).pipe(Effect.scoped),
  );
});
