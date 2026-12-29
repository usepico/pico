// @vitest-environment happy-dom
import { describe, expect, it, vi } from "@effect/vitest";
import * as Effect from "effect/Effect";
import type { Element as DomElement } from "happy-dom";
import { settled } from "@usepico/composer-ui/testing";
import { ConversationUi } from "@usepico/conversation-ui/api";
import { s1 } from "@usepico/conversation-ui/testing";
import { UiPlugin } from "@usepico/ui/client";
import { daemonDouble, entry, reply, said, show } from "../test/conversation.ts";

const stood = new Map<HTMLElement, number>();

// A scroller that holds the rows standAt places and moves them as scrollBy would.
const scrollerOf = (element: DomElement) => {
  stood.clear();
  const scroller = element.querySelector('[aria-label="Conversation"]') as unknown as HTMLElement;
  const scrolled: Array<{ top: number; behavior: string }> = [];
  scroller.getBoundingClientRect = () => ({ top: 100, height: 400 }) as DOMRect;
  scroller.scrollBy = ((options: { top: number; behavior: string }) => {
    scrolled.push(options);
    for (const [row, top] of stood) standAt(row, top - options.top);
  }) as never;
  return { scroller, scrolled };
};

const rowOf = (element: DomElement, seq: number) =>
  element.querySelector(`[data-seqs~="${seq}"]`) as unknown as HTMLElement | null;

const standAt = (row: HTMLElement, top: number) => {
  stood.set(row, top);
  row.getBoundingClientRect = () => ({ top, height: 40 }) as DOMRect;
};

describe("a conversation that is given a place", () => {
  it.effect(
    "scrolls the row of that seq to the middle of the view and marks it for 2.2 s, and does so again when the same place comes again",
    () =>
      Effect.gen(function* () {
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
        yield* Effect.addFinalizer(() => Effect.sync(() => vi.useRealTimers()));
        const daemon = yield* daemonDouble;
        const first = said("one");
        const target = said("two");
        yield* daemon.commit([first, target, said("three")]);
        const { element, arrive } = yield* show(daemon, s1);
        yield* settled(() => rowOf(element, target.seq) !== null);
        const { scrolled } = scrollerOf(element);
        const row = rowOf(element, target.seq) as HTMLElement;
        standAt(row, 1_000);

        yield* arrive({ seq: target.seq });
        yield* settled(() => scrolled.length > 0);
        expect(scrolled).toStrictEqual([{ top: 720, behavior: "smooth" }]);
        expect(row.hasAttribute("data-arrived")).toBe(true);
        expect(rowOf(element, first.seq)?.hasAttribute("data-arrived")).toBe(false);
        vi.advanceTimersByTime(2_199);
        expect(row.hasAttribute("data-arrived")).toBe(true);
        vi.advanceTimersByTime(1);
        expect(row.hasAttribute("data-arrived")).toBe(false);

        standAt(row, 1_500);
        yield* arrive({ seq: target.seq });
        yield* settled(() => scrolled.length > 1);
        expect(scrolled[1]).toStrictEqual({ top: 1_220, behavior: "smooth" });
        expect(row.hasAttribute("data-arrived")).toBe(true);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "waits for a row that is not drawn yet and goes to it once it is, from the same place",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        const first = said("one");
        yield* daemon.commit([first]);
        const { element, arrive } = yield* show(daemon, s1);
        yield* settled(() => rowOf(element, first.seq) !== null);
        const { scrolled } = scrollerOf(element);
        const later = said("later");
        yield* arrive({ seq: later.seq });
        yield* settled(() => false);
        expect(scrolled).toStrictEqual([]);

        yield* daemon.commit([later]);
        yield* settled(() => rowOf(element, later.seq) !== null);
        const row = rowOf(element, later.seq) as HTMLElement;
        standAt(row, 900);
        yield* settled(() => scrolled.length > 0 || row.hasAttribute("data-arrived"));
        expect(row.hasAttribute("data-arrived")).toBe(true);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps the row in the middle while rows above or below it are drawn, until the person scrolls",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        const target = said("one");
        yield* daemon.commit([target]);
        const { element, arrive } = yield* show(daemon, s1);
        yield* settled(() => rowOf(element, target.seq) !== null);
        const { scroller, scrolled } = scrollerOf(element);
        const row = rowOf(element, target.seq) as HTMLElement;
        standAt(row, 300);
        yield* arrive({ seq: target.seq });
        yield* settled(() => scrolled.length === 1);

        standAt(row, 420);
        yield* daemon.commit([said("below")]);
        yield* settled(() => scrolled.length === 2);
        expect(scrolled[1]).toStrictEqual({ top: 140, behavior: "instant" });

        scroller.dispatchEvent(new Event("wheel"));
        standAt(row, 600);
        yield* daemon.commit([said("further below")]);
        yield* settled(() => false);
        expect(scrolled.length).toBe(2);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "gives up a seq whose row another plugin dropped although its entries are held, and goes nowhere when a row for it shows after",
    () =>
      Effect.gen(function* () {
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
        yield* Effect.addFinalizer(() => Effect.sync(() => vi.useRealTimers()));
        const daemon = yield* daemonDouble;
        const one = said("one");
        const two = said("two");
        yield* daemon.commit([one, two]);
        const dropper = UiPlugin.define(UiPlugin.api("acme/dropper-ui", {}), {
          hooks: [
            ConversationUi.hooks.rows.on("filter", (rows) =>
              rows.filter((row) => !row.seqs.includes(two.seq as never)),
            ),
          ],
        });
        const { element, arrive, load } = yield* show(daemon, s1, [dropper]);
        yield* settled(() => rowOf(element, one.seq) !== null);
        expect(rowOf(element, two.seq)).toBeNull();
        const { scrolled } = scrollerOf(element);
        yield* arrive({ seq: two.seq });
        yield* settled(() => false);
        vi.advanceTimersByTime(300);
        yield* load([]);
        yield* settled(() => rowOf(element, two.seq) !== null);
        const row = rowOf(element, two.seq) as HTMLElement;
        standAt(row, 900);
        yield* settled(() => false);
        expect(scrolled).toStrictEqual([]);
        expect(element.querySelector("[data-arrived]")).toBeNull();
      }).pipe(Effect.scoped),
  );

  it.effect("ignores a place that holds no seq", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      const one = said("one");
      yield* daemon.commit([one, entry(s1, "run-start", {}, null, 3_000)]);
      const { element, arrive } = yield* show(daemon, s1);
      yield* settled(() => rowOf(element, one.seq) !== null);
      const { scrolled } = scrollerOf(element);
      yield* arrive({ line: 3 });
      yield* arrive("last");
      yield* settled(() => false);
      expect(scrolled).toStrictEqual([]);
      expect(element.querySelector("[data-arrived]")).toBeNull();
      standAt(rowOf(element, one.seq) as HTMLElement, 900);
      yield* arrive({ seq: one.seq });
      yield* settled(() => scrolled.length > 0);
      expect(scrolled.length).toBe(1);
    }).pipe(Effect.scoped),
  );
});
