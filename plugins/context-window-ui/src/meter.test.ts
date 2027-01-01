// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { daemonDouble, sessionId, settled, show } from "../test/meter.ts";

const s1 = sessionId(1);
const s2 = sessionId(2);
const window = 200_000;
const line = 150_000;

const reading = (used: number | null, contextWindow: number | null = window) => ({
  used,
  contextWindow,
  compactsAbove: contextWindow === null ? null : 0.75 * contextWindow,
});

describe("the meter", () => {
  it.effect(
    "shows a ring and the share of the window beside its name, and nothing before pico has said",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        const { element, trigger, popup } = yield* show(daemon, s1);
        yield* settled(() => daemon.subscribed.length === 1);
        expect(trigger()).toBeNull();
        yield* daemon.send(s1, reading(64_000));
        yield* settled(() => trigger() !== null);
        expect(trigger()?.textContent).toBe("32%");
        expect(trigger()?.getAttribute("aria-label")).toBe("Context window usage: 32%");
        expect(trigger()?.getAttribute("type")).toBe("button");
        expect(trigger()?.getAttribute("data-testid")).toBe("context-window-ui/meter");
        expect(element.querySelector("circle:not([stroke-dasharray])")).not.toBeNull();
        expect(
          element.querySelector("circle[stroke-dasharray]")?.getAttribute("stroke-dasharray"),
        ).toBe("32 100");
        expect(popup()).toBe("64k / 200k tokens · as of last reply");
      }).pipe(Effect.scoped),
  );

  it.effect("shows nothing, and no room, for a session with no reply, until its first reply", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      const { element, trigger } = yield* show(daemon, s1);
      yield* daemon.send(s1, null);
      yield* settled(() => daemon.subscribed.length === 1);
      yield* settled(() => false);
      const between = [...(element.firstElementChild?.children ?? [])].map((each) =>
        each.hasAttribute("data-before") || each.hasAttribute("data-after") ? "mark" : "meter",
      );
      expect(between).toStrictEqual(["mark", "meter", "mark"]);
      expect(
        element.querySelector("span:not([data-before]):not([data-after])")?.childNodes.length,
      ).toBe(0);
      expect(trigger()).toBeNull();
      yield* daemon.send(s1, reading(64_000));
      yield* settled(() => trigger() !== null);
      expect(trigger()?.textContent).toBe("32%");
    }).pipe(Effect.scoped),
  );

  it.effect(
    "warns above the line pico compacts at, and not at it, and says so in the tooltip as well as in the color",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        const { trigger, popup } = yield* show(daemon, s1);
        yield* daemon.send(s1, reading(line));
        yield* settled(() => trigger() !== null);
        expect(trigger()?.hasAttribute("data-warning")).toBe(false);
        expect(popup()).toBe("150k / 200k tokens · as of last reply");
        yield* daemon.send(s1, reading(156_000));
        yield* settled(() => trigger()?.textContent === "78%");
        expect(trigger()?.hasAttribute("data-warning")).toBe(true);
        expect(popup()).toBe(
          "156k / 200k tokens · as of last reply" + "Compacts automatically above 75%",
        );
      }).pipe(Effect.scoped),
  );

  it.effect(
    "is a dash and an empty ring right after a compaction, and the new number after the next reply",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        const { element, trigger, popup } = yield* show(daemon, s1);
        yield* daemon.send(s1, reading(156_000));
        yield* settled(() => trigger()?.textContent === "78%");
        yield* daemon.send(s1, reading(null));
        yield* settled(() => trigger()?.textContent === "–");
        expect(trigger()?.hasAttribute("data-warning")).toBe(false);
        expect(element.querySelector("circle[stroke-dasharray]")).toBeNull();
        expect(element.querySelector("circle")).not.toBeNull();
        expect(popup()).toBe("Compacted. Updates after the next reply.");
        yield* daemon.send(s1, reading(20_000));
        yield* settled(() => trigger()?.textContent === "10%");
      }).pipe(Effect.scoped),
  );

  it.effect("shows only the tokens used, with no ring, for a model whose window is unknown", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      const { element, trigger, popup } = yield* show(daemon, s1);
      yield* daemon.send(s1, reading(64_000, null));
      yield* settled(() => trigger() !== null);
      expect(trigger()?.textContent).toBe("64k");
      expect(trigger()?.getAttribute("aria-label")).toBe("Context window usage: 64k tokens used");
      expect(trigger()?.hasAttribute("data-warning")).toBe(false);
      expect(element.querySelector("svg")).toBeNull();
      expect(popup()).toBe("64k tokens used · as of last reply");
    }).pipe(Effect.scoped),
  );

  it.effect(
    "shows the numbers of the session it is given, and none of another while it waits",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        const { trigger, switchTo } = yield* show(daemon, s1);
        yield* daemon.send(s1, reading(64_000));
        yield* settled(() => trigger()?.textContent === "32%");
        expect(trigger()?.textContent).toBe("32%");
        expect(daemon.subscribed).toStrictEqual([s1]);
        switchTo(s2);
        yield* settled(() => daemon.subscribed.includes(s2));
        expect(trigger()).toBeNull();
        yield* daemon.send(s2, reading(100_000));
        yield* settled(() => trigger()?.textContent === "50%");
        expect(trigger()?.textContent).toBe("50%");
        expect(daemon.subscribed).toStrictEqual([s1, s2]);
      }).pipe(Effect.scoped),
  );

  it.effect("keeps the last number while pico is away and asks again until it is back", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      const { trigger } = yield* show(daemon, s1);
      yield* daemon.send(s1, reading(64_000));
      yield* settled(() => trigger()?.textContent === "32%");
      yield* daemon.cutLink;
      yield* settled(() => daemon.subscribed.length === 1);
      for (let n = 0; n < 5; n++) yield* settled(() => false);
      expect(trigger()?.textContent).toBe("32%");
      yield* daemon.restoreLink;
      yield* daemon.send(s1, reading(80_000));
      yield* settled(() => trigger()?.textContent === "40%");
      expect(daemon.subscribed.length).toBeGreaterThan(1);
    }).pipe(Effect.scoped),
  );

  it.effect("does nothing on a click, and has no form to submit", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      const { trigger } = yield* show(daemon, s1);
      yield* daemon.send(s1, reading(64_000));
      yield* settled(() => trigger() !== null);
      let submitted = false;
      trigger()?.addEventListener("click", (event) => {
        submitted = event.defaultPrevented;
      });
      (trigger() as unknown as { click: () => void }).click();
      yield* settled(() => false);
      expect(trigger()?.textContent).toBe("32%");
      expect(trigger()?.getAttribute("type")).toBe("button");
      expect(submitted).toBe(false);
    }).pipe(Effect.scoped),
  );
});
