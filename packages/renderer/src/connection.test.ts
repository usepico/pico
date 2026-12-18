import { describe, expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import type { Attempt, Attempted, Client, Shown } from "@usepico/renderer";
import { makeForeground, makeRelay, reconnect } from "@usepico/renderer/testing";

const unused = () => Promise.reject(new Error("unused"));

const client: Client = { call: unused, subscribe: () => () => undefined, sha256: unused };

// An attempt that fails each time, or connects while up is set, keeping the time of each attempt.
const daemon = () => {
  const times: Array<number> = [];
  let up = false;
  let lose: Deferred.Deferred<string> | undefined;
  const attempt: Attempt<string> = Effect.gen(function* () {
    times.push(yield* Clock.currentTimeMillis);
    const lost = yield* Deferred.make<string>();
    const attempted: Attempted<string> = up
      ? { _tag: "Connected", roots: [], client, lost: Deferred.await(lost) }
      : { _tag: "Unreachable", failure: "nothing listens" };
    lose = lost;
    return attempted;
  });
  return {
    attempt,
    times,
    start: () => {
      up = true;
    },
    stop: Effect.suspend(() => {
      up = false;
      return lose === undefined ? Effect.void : Deferred.succeed(lose, "its websocket closed");
    }),
  };
};

const run = (attempt: Attempt<string>, active = true) =>
  Effect.gen(function* () {
    const shown: Array<Shown<string>> = [];
    const foreground = makeForeground(active);
    const fiber = yield* Effect.forkChild(
      reconnect(
        attempt,
        makeRelay(unused),
        foreground,
        () => undefined,
        (each) => shown.push(each),
      ),
    );
    return { shown, foreground, fiber };
  });

const seconds = (times: ReadonlyArray<number>) => times.map((time) => time / 1000);

describe("reconnect", () => {
  it.effect(
    "attempts again after 250 ms, then after twice the last wait up to 5 s, and starts the waits over once it connects",
    () =>
      Effect.gen(function* () {
        const pico = daemon();
        const { fiber } = yield* run(pico.attempt);
        yield* TestClock.adjust("60 seconds");
        expect(seconds(pico.times)).toStrictEqual([
          0, 0.25, 0.75, 1.75, 3.75, 7.75, 12.75, 17.75, 22.75, 27.75, 32.75, 37.75, 42.75, 47.75,
          52.75, 57.75,
        ]);
        pico.start();
        yield* TestClock.adjust("5 seconds");
        yield* pico.stop;
        pico.times.length = 0;
        yield* TestClock.adjust("2 seconds");
        expect(seconds(pico.times)).toStrictEqual([65.25, 65.75, 66.75]);
        yield* Fiber.interrupt(fiber);
      }),
  );

  it.effect(
    "shows the last roots while down, how long the daemon has been out of reach, and the last failure",
    () =>
      Effect.gen(function* () {
        const pico = daemon();
        pico.start();
        const { shown, fiber } = yield* run(pico.attempt);
        yield* TestClock.adjust("1 second");
        yield* pico.stop;
        yield* TestClock.adjust("1 second");
        expect(
          shown.map(({ roots, down }) => ({
            roots,
            failure: down?.failure,
            downFor: down === undefined ? undefined : Duration.toMillis(down.downFor),
          })),
        ).toStrictEqual([
          { roots: [], failure: undefined, downFor: undefined },
          { roots: [], failure: "its websocket closed", downFor: 0 },
          { roots: [], failure: "nothing listens", downFor: 250 },
          { roots: [], failure: "nothing listens", downFor: 750 },
        ]);
        yield* Fiber.interrupt(fiber);
      }),
  );

  it.effect(
    "attempts nothing while the app is in the background, and attempts at once when it comes to the front, during a wait or after, with the waits started over",
    () =>
      Effect.gen(function* () {
        const pico = daemon();
        const { foreground, fiber } = yield* run(pico.attempt);
        yield* TestClock.adjust("10 seconds");
        expect(seconds(pico.times)).toStrictEqual([0, 0.25, 0.75, 1.75, 3.75, 7.75]);
        foreground.set(false);
        foreground.set(true);
        yield* TestClock.adjust("1 second");
        expect(seconds(pico.times.slice(6))).toStrictEqual([10, 10.25, 10.75]);
        foreground.set(false);
        yield* TestClock.adjust("60 seconds");
        expect(seconds(pico.times.slice(9))).toStrictEqual([]);
        foreground.set(true);
        yield* TestClock.adjust("1 second");
        expect(seconds(pico.times.slice(9))).toStrictEqual([71, 71.25, 71.75]);
        yield* Fiber.interrupt(fiber);
      }),
  );

  it.effect(
    "gives up an attempt still in flight when the app comes to the front, closing what it opened before it attempts again at once",
    () =>
      Effect.gen(function* () {
        const events: Array<string> = [];
        let attempts = 0;
        const hanging: Attempt<string> = Effect.gen(function* () {
          attempts += 1;
          const at = attempts;
          events.push(`open ${at} at ${(yield* Clock.currentTimeMillis) / 1000}`);
          yield* Effect.addFinalizer(() => Effect.sync(() => events.push(`close ${at}`)));
          return yield* Effect.never;
        });
        const { foreground, fiber } = yield* run(hanging);
        yield* TestClock.adjust("2 seconds");
        foreground.set(false);
        yield* TestClock.adjust("1 second");
        foreground.set(true);
        yield* TestClock.adjust("1 second");
        expect(events).toStrictEqual(["open 1 at 0", "close 1", "open 2 at 3"]);
        yield* Fiber.interrupt(fiber);
      }),
  );

  it.effect(
    "attempts nothing when the app comes to the front and goes back before the loop wakes, and attempts once it stays in front",
    () =>
      Effect.gen(function* () {
        const pico = daemon();
        const { foreground, fiber } = yield* run(pico.attempt, false);
        foreground.set(true);
        foreground.set(false);
        yield* TestClock.adjust("60 seconds");
        expect(seconds(pico.times)).toStrictEqual([]);
        foreground.set(true);
        yield* TestClock.adjust("1 second");
        expect(seconds(pico.times)).toStrictEqual([60, 60.25, 60.75]);
        yield* Fiber.interrupt(fiber);
      }),
  );
});
