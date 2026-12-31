// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import type { Window } from "happy-dom";
import { daemonDouble, sessionId, settled, show } from "../test/meter.ts";

const dom = globalThis as unknown as Window;
const s1 = sessionId(1);
const s2 = sessionId(2);
const reading = { used: 64_000, contextWindow: 200_000, compactsAbove: 150_000 };
const tokens = "64k / 200k tokens · as of last reply";

const rowOf = (cost?: number, failed: ReadonlyArray<{ source: string; message: string }> = []) => ({
  rows: [
    {
      requests: 3,
      usage: {
        input: 1,
        output: 1,
        cacheRead: 0,
        cacheWrite: 0,
        ...(cost === undefined ? {} : { cost }),
      },
    },
  ],
  failed,
});

const hover = (trigger: { dispatchEvent: (event: never) => boolean } | null) =>
  Effect.gen(function* () {
    trigger?.dispatchEvent(new dom.PointerEvent("pointerenter", { pointerType: "mouse" }) as never);
    yield* TestClock.adjust(800);
    yield* settled(() => false);
  });

const close = Effect.gen(function* () {
  dom.document.dispatchEvent(
    new dom.KeyboardEvent("keydown", { key: "Escape", bubbles: true }) as never,
  );
  yield* settled(() => false);
});

const shown = (cost?: number) =>
  Effect.gen(function* () {
    const daemon = yield* daemonDouble;
    daemon.answerReports(() => Effect.succeed(rowOf(cost)));
    const meter = yield* show(daemon, s1);
    yield* daemon.send(s1, reading);
    yield* settled(() => meter.trigger() !== null);
    return { daemon, ...meter };
  });

type Meter = Effect.Success<ReturnType<typeof shown>>;

describe("the session cost in the tooltip", () => {
  it.effect(
    "adds the estimated cost of the session as the last line when the tooltip opens, and asks pico/stats for this session only",
    () =>
      Effect.gen(function* () {
        const { daemon, trigger, popup, description } = yield* shown(1.84);
        expect(popup()).toBe(tokens);
        yield* hover(trigger());
        expect(daemon.asked).toStrictEqual([s1]);
        expect(popup()).toBe(`${tokens}Session cost (est.) $1.84`);
        expect(description()).toContain("Session cost (est.) $1.84");
        expect(trigger()?.textContent).toBe("32%");
        const lines = [...dom.document.querySelectorAll("[role='tooltip'] p")];
        expect(lines.map((line) => line.className.includes("note"))).toStrictEqual([false, true]);
      }).pipe(Effect.scoped),
  );

  it.effect("puts the cost after the compaction notice and under the compacted message", () =>
    Effect.gen(function* () {
      const { daemon, trigger, popup } = yield* shown(0.5);
      yield* daemon.send(s1, { ...reading, used: 156_000 });
      yield* settled(() => trigger()?.textContent === "78%");
      yield* hover(trigger());
      expect(popup()).toBe(
        "156k / 200k tokens · as of last replyCompacts automatically above 75%Session cost (est.) $0.50",
      );
      yield* close;
      yield* daemon.send(s1, { ...reading, used: null });
      yield* settled(() => trigger()?.textContent === "–");
      yield* hover(trigger());
      expect(popup()).toBe("Compacted. Updates after the next reply.Session cost (est.) $0.50");
    }).pipe(Effect.scoped),
  );

  it.effect(
    "shows no cost line when the row has no cost, when there is no row, and when the call fails",
    () =>
      Effect.gen(function* () {
        const { daemon, trigger, popup } = yield* shown();
        const answers = [
          Effect.succeed(rowOf()),
          Effect.succeed({ rows: [], failed: [] }),
          Effect.fail({ _tag: "Offline", reason: "pico is away" } as const),
          Effect.fail({ _tag: "Failed", message: "stats is off", invalid: true } as const),
        ];
        for (const answer of answers) {
          daemon.answerReports(() => answer);
          yield* hover(trigger());
          expect(popup()).toBe(tokens);
          expect(trigger()?.textContent).toBe("32%");
          yield* close;
        }
        expect(daemon.asked).toHaveLength(answers.length);
      }).pipe(Effect.scoped),
  );

  it.effect("asks again at each open and shows nothing of the earlier open while it loads", () =>
    Effect.gen(function* () {
      const { daemon, trigger, popup } = yield* shown(1.84);
      yield* hover(trigger());
      expect(popup()).toBe(`${tokens}Session cost (est.) $1.84`);
      yield* close;
      const second = yield* Deferred.make<ReturnType<typeof rowOf>>();
      daemon.answerReports(() => Deferred.await(second));
      yield* hover(trigger());
      expect(popup()).toBe(tokens);
      yield* Deferred.succeed(second, rowOf(2));
      yield* settled(() => popup()?.includes("$2.00") === true);
      expect(popup()).toBe(`${tokens}Session cost (est.) $2.00`);
      expect(daemon.asked).toStrictEqual([s1, s1]);
    }).pipe(Effect.scoped),
  );

  it.effect("shows no cost of another session when the meter switches to it", () =>
    Effect.gen(function* () {
      const { daemon, trigger, popup, switchTo } = yield* shown(1.84);
      yield* daemon.send(s2, reading);
      yield* hover(trigger());
      expect(popup()).toBe(`${tokens}Session cost (est.) $1.84`);
      switchTo(s2);
      yield* settled(() => trigger() !== null && !popup()?.includes("$1.84"));
      expect(popup()).toBe(tokens);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "shows no cost line when a source could not be read, since the sum would understate",
    () =>
      Effect.gen(function* () {
        const { daemon, trigger, popup, description } = yield* shown(1.84);
        daemon.answerReports(() =>
          Effect.succeed(rowOf(1.84, [{ source: "acme/images", message: "the key expired" }])),
        );
        yield* hover(trigger());
        expect(daemon.asked).toStrictEqual([s1]);
        expect(popup()).toBe(tokens);
        expect(description()).toBe(tokens);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "stops the call when the tooltip closes, so that at most one call is out however often it opens, and drops its answer",
    () =>
      Effect.gen(function* () {
        const { daemon, trigger, popup } = yield* shown();
        const answers: Array<Deferred.Deferred<ReturnType<typeof rowOf>>> = [];
        daemon.answerReports(() =>
          Effect.gen(function* () {
            const pending = yield* Deferred.make<ReturnType<typeof rowOf>>();
            answers.push(pending);
            return yield* Deferred.await(pending);
          }),
        );
        for (let opens = 1; opens <= 3; opens += 1) {
          yield* hover(trigger());
          expect(daemon.asked).toHaveLength(opens);
          expect(daemon.interrupted).toHaveLength(opens - 1);
          yield* close;
          expect(daemon.interrupted).toHaveLength(opens);
        }
        yield* hover(trigger());
        for (const pending of answers.slice(0, 3)) yield* Deferred.succeed(pending, rowOf(9));
        yield* settled(() => false);
        expect(popup()).toBe(tokens);
        yield* Deferred.succeed(answers[3] as (typeof answers)[number], rowOf(2));
        yield* settled(() => popup()?.includes("$2.00") === true);
        expect(daemon.interrupted).toHaveLength(3);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "cuts the call when the meter goes while the tooltip is open, and after it returns shows nothing old and asks again at the next open",
    () =>
      Effect.gen(function* () {
        const { daemon, trigger, popup } = yield* shown();
        const pending = yield* Deferred.make<ReturnType<typeof rowOf>>();
        daemon.answerReports(() => Deferred.await(pending));
        yield* hover(trigger());
        expect(daemon.asked).toStrictEqual([s1]);
        yield* daemon.send(s1, null);
        yield* settled(() => trigger() === null);
        expect(daemon.interrupted).toStrictEqual([s1]);
        yield* Deferred.succeed(pending, rowOf(1.84));
        yield* daemon.send(s1, reading);
        yield* settled(() => trigger() !== null);
        expect(popup()).toBe(tokens);
        daemon.answerReports(() => Effect.succeed(rowOf(2)));
        yield* hover(trigger());
        expect(daemon.asked).toStrictEqual([s1, s1]);
        expect(popup()).toBe(`${tokens}Session cost (est.) $2.00`);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "cuts the call when the meter switches to another session while the tooltip is open, and opens closed on the other session",
    () =>
      Effect.gen(function* () {
        const { daemon, trigger, popup, description, switchTo } = yield* shown();
        daemon.answerReports(() => Deferred.await(Deferred.makeUnsafe<ReturnType<typeof rowOf>>()));
        yield* daemon.send(s2, reading);
        yield* hover(trigger());
        expect(daemon.asked).toStrictEqual([s1]);
        switchTo(s2);
        yield* settled(() => daemon.interrupted.length === 1);
        expect(daemon.interrupted).toStrictEqual([s1]);
        yield* settled(() => trigger() !== null);
        expect(popup()).toBe(tokens);
        expect(description()).toBe(tokens);
        daemon.answerReports(() => Effect.succeed(rowOf(3)));
        yield* hover(trigger());
        expect(daemon.asked).toStrictEqual([s1, s2]);
        expect(popup()).toBe(`${tokens}Session cost (est.) $3.00`);
      }).pipe(Effect.scoped),
  );

  const cachedBoth = (answer: Parameters<Meter["daemon"]["answerReports"]>[0]) =>
    Effect.gen(function* () {
      const meter = yield* shown();
      yield* meter.daemon.send(s2, reading);
      yield* settled(() => false);
      meter.switchTo(s2);
      yield* settled(() => meter.trigger() !== null);
      yield* settled(() => false);
      meter.daemon.answerReports(answer);
      yield* hover(meter.trigger());
      return meter;
    });

  it.effect(
    "opens closed on a session whose usage is still cached, without the amount of the session it came from",
    () =>
      Effect.gen(function* () {
        const { popup, description, switchTo } = yield* cachedBoth(() => Effect.succeed(rowOf(2)));
        expect(popup()).toBe(`${tokens}Session cost (est.) $2.00`);
        switchTo(s1);
        yield* settled(() => false);
        expect(popup()).toBe(tokens);
        expect(description()).toBe(tokens);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "cuts the call of the session it came from when the meter switches to a session whose usage is still cached",
    () =>
      Effect.gen(function* () {
        const { daemon, switchTo } = yield* cachedBoth(() =>
          Deferred.await(Deferred.makeUnsafe<ReturnType<typeof rowOf>>()),
        );
        expect(daemon.asked.at(-1)).toBe(s2);
        switchTo(s1);
        yield* settled(() => daemon.interrupted.at(-1) === s2);
        expect(daemon.interrupted).toStrictEqual([s2]);
      }).pipe(Effect.scoped),
  );

  it.effect("leaves no amount in the description of the trigger once the tooltip is closed", () =>
    Effect.gen(function* () {
      const { trigger, description } = yield* shown(1.84);
      yield* hover(trigger());
      expect(description()).toContain("$1.84");
      yield* close;
      expect(description() ?? "").not.toContain("$");
    }).pipe(Effect.scoped),
  );

  it.effect("shows the ring and the tokens at once while pico/stats has not answered", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      daemon.answerReports(() => Effect.never);
      const { trigger, popup } = yield* show(daemon, s1);
      yield* daemon.send(s1, reading);
      yield* settled(() => trigger() !== null);
      yield* hover(trigger());
      expect(daemon.asked).toStrictEqual([s1]);
      expect(trigger()?.textContent).toBe("32%");
      expect(popup()).toBe(tokens);
    }).pipe(Effect.scoped),
  );

  it.effect("shows the cost line to keyboard focus as well", () =>
    Effect.gen(function* () {
      const { trigger, popup, description } = yield* shown(1.84);
      (trigger() as unknown as HTMLElement).focus();
      yield* TestClock.adjust(800);
      yield* settled(() => popup()?.includes("$1.84") === true);
      expect(description()).toBe(`${tokens}Session cost (est.) $1.84`);
    }).pipe(Effect.scoped),
  );

  it.effect("asks once when hover and keyboard focus open the same tooltip", () =>
    Effect.gen(function* () {
      const { daemon, trigger, popup } = yield* shown(1.84);
      yield* hover(trigger());
      (trigger() as unknown as HTMLElement).focus();
      yield* settled(() => false);
      expect(daemon.asked).toHaveLength(1);
      expect(popup()).toBe(`${tokens}Session cost (est.) $1.84`);
    }).pipe(Effect.scoped),
  );

  it.effect("writes a cost under a cent with its first two significant digits", () =>
    Effect.gen(function* () {
      const { trigger, popup } = yield* shown(0.0042);
      yield* hover(trigger());
      expect(popup()).toBe(`${tokens}Session cost (est.) $0.0042`);
    }).pipe(Effect.scoped),
  );
});
