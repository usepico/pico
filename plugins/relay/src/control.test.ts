import { describe, expect, it } from "@effect/vitest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import { tempDir, untilSleeping, warningsInto } from "@usepico/kernel/testing";
import { boot, paired, pairClient, resumeClient } from "../test/pico.ts";
import { ProbeApi } from "../test/probe.ts";
import { scriptedRelay } from "../test/scripted-relay.ts";
import { elapse, settled, until } from "../test/time.ts";

const { echo } = ProbeApi.actions;
const hi = { text: "hi" };

// Checks that pico waits each of these times, in milliseconds, before it dials again.
const retries = (waits: ReadonlyArray<number>, dials: () => number) =>
  Effect.gen(function* () {
    const before = dials();
    for (const [at, wait] of waits.entries()) {
      yield* untilSleeping(wait);
      yield* TestClock.adjust(wait - 1);
      yield* settled;
      expect(dials()).toBe(before + at);
      yield* TestClock.adjust(1);
      yield* until(() => dials() === before + at + 1);
    }
  });

describe("pico/relay's connection to the relay", { timeout: 20_000 }, () => {
  it.effect(
    "is dialed again after 0.5 seconds, then twice as long each time up to 30, with one warning for the whole outage, and lets a paired phone in once the relay is back",
    () =>
      Effect.gen(function* () {
        const warnings: Array<string> = [];
        yield* Effect.gen(function* () {
          const { pico, proxy } = yield* paired;
          const link = yield* pico.link;
          const { credential } = yield* pairClient(link);
          yield* proxy.goDown;
          yield* retries([500, 1000, 2000, 4000, 8000, 16_000, 30_000, 30_000], proxy.refused);
          expect(warnings).toStrictEqual([
            `pico/relay has no connection to ${proxy.url} and keeps trying: it closed the connection with code 1006`,
          ]);
          yield* untilSleeping(30_000);
          yield* proxy.comeBack;
          yield* TestClock.adjust("30 seconds");
          yield* until(() => proxy.open("control").length === 1);
          const phone = yield* resumeClient(link, credential);
          expect((yield* phone.call(echo.name, hi))._tag).toBe("Success");
          yield* elapse(Duration.seconds(30));
          yield* proxy.goDown;
          yield* until(() => warnings.length === 2);
          const refused = proxy.refused();
          yield* retries([500, 1000], () => proxy.refused() - refused);
        }).pipe(Effect.provide(warningsInto(warnings)));
      }).pipe(Effect.scoped),
  );

  it.effect(
    "stays open while the relay answers its pings, and is dialed again once three in a row went unanswered, when a phone's connection is cut too",
    () =>
      Effect.gen(function* () {
        const { pico, proxy, direct } = yield* paired;
        const link = yield* pico.link;
        const { credential } = yield* pairClient(link);
        yield* elapse(Duration.minutes(1));
        expect(proxy.links("control")).toHaveLength(1);
        expect(proxy.open("server")).toHaveLength(1);
        yield* proxy.silence;
        yield* elapse(Duration.seconds(7));
        expect(proxy.links("control")).toHaveLength(1);
        yield* elapse(Duration.seconds(2));
        yield* until(() => proxy.links("control").length === 2);
        yield* until(() => proxy.open("control").length === 1 && proxy.open("server").length === 0);
        const phone = yield* resumeClient(link, credential, direct);
        expect((yield* phone.call(echo.name, hi))._tag).toBe("Success");
      }).pipe(Effect.scoped),
  );

  it.effect("ends without ending a phone's, which is not dialed again once it is back", () =>
    Effect.gen(function* () {
      const { pico, proxy } = yield* paired;
      const phone = yield* pairClient(yield* pico.link);
      for (const control of proxy.open("control")) yield* control.drop;
      yield* settled;
      expect((yield* phone.call(echo.name, hi))._tag).toBe("Success");
      yield* elapse(Duration.seconds(1));
      yield* until(() => proxy.open("control").length === 1);
      yield* settled;
      expect((yield* phone.call(echo.name, hi))._tag).toBe("Success");
      expect(proxy.links("server")).toHaveLength(1);
    }).pipe(Effect.scoped),
  );

  it.effect("sends one message when it opens", () =>
    Effect.gen(function* () {
      const relay = yield* scriptedRelay;
      yield* boot(yield* tempDir, relay.url);
      yield* until(() => relay.messages.length > 0);
      yield* elapse(Duration.seconds(10));
      expect(relay.messages).toHaveLength(1);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "is dialed ever more slowly, with one warning, while the relay takes it and drops it at once, and quotes the relay's reason",
    () =>
      Effect.gen(function* () {
        const warnings: Array<string> = [];
        const relay = yield* scriptedRelay;
        relay.hangUp(4000, 'go "away"\n');
        yield* boot(yield* tempDir, relay.url).pipe(Effect.provide(warningsInto(warnings)));
        yield* until(() => relay.dials() === 1);
        yield* retries([500, 1000, 2000, 4000], relay.dials);
        expect(warnings).toStrictEqual([
          `pico/relay has no connection to ${relay.url} and keeps trying: it closed the connection with code 4000 and "go \\"away\\"\\n"`,
        ]);
      }).pipe(Effect.scoped),
  );
});
