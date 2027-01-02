// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "@effect/vitest";
import * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";
import { ConversationUi, rowTypes } from "@usepico/conversation-ui/api";
import { s1 } from "@usepico/conversation-ui/testing";
import { UiPlugin } from "@usepico/ui/client";
import { settled } from "@usepico/composer-ui/testing";
import { daemonDouble, idle, reply, said, show } from "../test/conversation.ts";
import { rowOf, scrollerOf, standAt } from "../test/stood.ts";

// A place store in memory: what the tab kept before, and each place it is given.
const store = (first: Schema.Json | null) => {
  const kept: Array<Schema.Json> = [];
  return {
    kept,
    place: {
      last: Effect.sync(() => kept.at(-1) ?? first),
      keep: (place: Schema.Json) => Effect.sync(() => void kept.push(place)),
    },
  };
};

const scroll = (scroller: HTMLElement) => scroller.dispatchEvent(new Event("scroll"));

// happy-dom lays nothing out: a row that a test does not stand somewhere is 100 px tall at the top.
const rectOf: (this: HTMLElement) => DOMRect = Reflect.get(
  HTMLElement.prototype,
  "getBoundingClientRect",
);

describe("a conversation whose tab kept a place that is gone, late or taken over", () => {
  beforeEach(() => {
    HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
      return this.hasAttribute("data-seqs")
        ? ({ top: 0, bottom: 100, height: 100 } as DOMRect)
        : rectOf.call(this);
    };
  });
  afterEach(() => {
    HTMLElement.prototype.getBoundingClientRect = rectOf;
  });

  it.effect(
    "stands at the nearest earlier row when the kept row is gone, and at the end when none is earlier, without waiting",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        const [one, two, three] = [said("one"), said("two"), said("three")];
        yield* daemon.commit([one, two, three]);
        const dropping = (...gone: ReadonlyArray<number>) =>
          UiPlugin.define(UiPlugin.api("acme/dropper-ui", {}), {
            hooks: [
              ConversationUi.hooks.rows.on("filter", (rows) =>
                rows.filter((row) => !gone.some((seq) => row.seqs.includes(seq as never))),
              ),
            ],
          });
        const earlier = store({
          atEnd: false,
          message: two.seq,
          type: rowTypes.user,
          row: String(two.seq),
          offset: 40,
        });
        const shown = yield* show(
          daemon,
          s1,
          [dropping(two.seq)],
          [],
          undefined,
          null,
          undefined,
          earlier.place,
        );
        const { scrolled } = scrollerOf(shown.element);
        yield* settled(() => scrolled.length === 1);
        expect(scrolled).toStrictEqual([{ top: -100, behavior: "instant" }]);
        expect(shown.element.querySelector("[data-arriving]")).toBeNull();

        const none = store({
          atEnd: false,
          message: one.seq,
          type: rowTypes.user,
          row: String(one.seq),
          offset: 40,
        });
        const bare = yield* show(
          daemon,
          s1,
          [dropping(one.seq)],
          [],
          undefined,
          null,
          undefined,
          none.place,
        );
        const { scrolled: none_ } = scrollerOf(bare.element);
        yield* settled(() => rowOf(bare.element, two.seq) !== null);
        yield* idle;
        expect(none_).toStrictEqual([]);
        expect(bare.element.querySelector("[data-arriving]")).toBeNull();
      }).pipe(Effect.scoped),
  );

  it.effect(
    "waits for a kept row that is not drawn yet, keeping nothing and saying a place is on its way, and lets a place that does not decode open at the end",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        const one = said("one");
        yield* daemon.commit([one]);
        const later = said("later");
        const memory = store({
          atEnd: false,
          message: later.seq,
          type: rowTypes.user,
          row: String(later.seq),
          offset: 0,
        });
        const { element } = yield* show(
          daemon,
          s1,
          [],
          [],
          undefined,
          null,
          undefined,
          memory.place,
        );
        const { scroller, scrolled } = scrollerOf(element);
        yield* settled(() => rowOf(element, one.seq) !== null);
        scroll(scroller);
        yield* idle;
        expect(memory.kept).toStrictEqual([]);
        expect(scroller.hasAttribute("data-arriving")).toBe(true);
        yield* daemon.commit([later]);
        yield* settled(() => scrolled.length === 1);
        expect(scroller.hasAttribute("data-arriving")).toBe(false);

        const broken = store({ message: "x" });
        const opened = yield* show(daemon, s1, [], [], undefined, null, undefined, broken.place);
        const { scroller: end, scrolled: none } = scrollerOf(opened.element);
        yield* settled(() => rowOf(opened.element, one.seq) !== null);
        yield* idle;
        expect(none).toStrictEqual([]);
        expect(end.hasAttribute("data-arriving")).toBe(false);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps waiting while there are no rows at all, and gives up ten seconds after they come",
    () =>
      Effect.gen(function* () {
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
        yield* Effect.addFinalizer(() => Effect.sync(() => vi.useRealTimers()));
        const daemon = yield* daemonDouble;
        const memory = store({
          atEnd: false,
          message: 100_000,
          type: rowTypes.user,
          row: "100000",
          offset: 0,
        });
        const { element } = yield* show(
          daemon,
          s1,
          [],
          [],
          undefined,
          null,
          undefined,
          memory.place,
        );
        const { scroller } = scrollerOf(element);
        vi.advanceTimersByTime(35_000);
        expect(scroller.hasAttribute("data-arriving")).toBe(true);
        yield* daemon.commit([reply(1_000, [{ type: "text", text: "one" }])]);
        yield* settled(() => element.querySelector("[data-seqs]") !== null);
        yield* settled(() => scroller.hasAttribute("data-arriving"));
        expect(scroller.hasAttribute("data-arriving")).toBe(true);
        vi.advanceTimersByTime(9_900);
        expect(scroller.hasAttribute("data-arriving")).toBe(true);
        vi.advanceTimersByTime(200);
        yield* settled(() => !scroller.hasAttribute("data-arriving"));
        expect(scroller.hasAttribute("data-arriving")).toBe(false);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "goes to the end when the kept row it stood at is taken away and no row is before it",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        const [one, two] = [said("one"), said("two")];
        yield* daemon.commit([one, two]);
        const memory = store({
          atEnd: false,
          message: one.seq,
          type: rowTypes.user,
          row: String(one.seq),
          offset: 40,
        });
        const { element } = yield* show(
          daemon,
          s1,
          [],
          [],
          undefined,
          null,
          undefined,
          memory.place,
        );
        const { scroller, scrolled } = scrollerOf(element);
        yield* settled(() => scrolled.length === 1);
        expect(scrolled[0]?.top).toBeLessThan(0);
        rowOf(element, one.seq)?.remove();
        yield* settled(() => scrolled.length === 2);
        expect(scrolled[1]).toStrictEqual({ top: -(scrolled[0]?.top ?? 0), behavior: "instant" });
        expect(scroller.hasAttribute("data-arriving")).toBe(false);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "gives up a jump ten seconds after it was made, also while there are no rows, and keeps waiting for a kept place",
    () =>
      Effect.gen(function* () {
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
        yield* Effect.addFinalizer(() => Effect.sync(() => vi.useRealTimers()));
        const daemon = yield* daemonDouble;
        const { element, arrive } = yield* show(
          daemon,
          s1,
          [],
          [],
          undefined,
          null,
          undefined,
          store(null).place,
        );
        const { scroller } = scrollerOf(element);
        yield* arrive({ seq: 100_000 });
        yield* settled(() => scroller.hasAttribute("data-arriving"));
        expect(scroller.hasAttribute("data-arriving")).toBe(true);
        vi.advanceTimersByTime(10_000);
        yield* settled(() => !scroller.hasAttribute("data-arriving"));
        expect(scroller.hasAttribute("data-arriving")).toBe(false);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "takes a scroll that left the end as the person's while the kept place waits for its row",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        const one = said("one");
        yield* daemon.commit([one]);
        const later = said("later");
        const memory = store({
          atEnd: false,
          message: later.seq,
          type: rowTypes.user,
          row: String(later.seq),
          offset: 0,
        });
        const { element } = yield* show(
          daemon,
          s1,
          [],
          [],
          undefined,
          null,
          undefined,
          memory.place,
        );
        const { scroller, scrolled } = scrollerOf(element);
        yield* settled(() => rowOf(element, one.seq) !== null);
        scroller.scrollTo({ top: -200, behavior: "instant" });
        scroll(scroller);
        expect(scroller.hasAttribute("data-arriving")).toBe(false);
        yield* daemon.commit([later]);
        yield* idle;
        expect(scrolled).toStrictEqual([{ top: -200, behavior: "instant" }]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "ends the restore of a kept place at a finger that comes down, whether it waits for its row or holds it, and not the wait for a jump",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        const one = said("one");
        yield* daemon.commit([one]);
        const later = said("later");
        const waiting = store({
          atEnd: false,
          message: later.seq,
          type: rowTypes.user,
          row: String(later.seq),
          offset: 0,
        });
        const shown = yield* show(daemon, s1, [], [], undefined, null, undefined, waiting.place);
        const { scroller, scrolled } = scrollerOf(shown.element);
        yield* settled(() => rowOf(shown.element, one.seq) !== null);
        expect(scroller.hasAttribute("data-arriving")).toBe(true);
        scroller.dispatchEvent(new Event("touchstart"));
        expect(scroller.hasAttribute("data-arriving")).toBe(false);
        yield* daemon.commit([later]);
        yield* idle;
        expect(scrolled).toStrictEqual([]);
        expect(waiting.kept).toStrictEqual([]);

        const held = store({
          atEnd: false,
          message: one.seq,
          type: rowTypes.user,
          row: String(one.seq),
          offset: 40,
        });
        const again = yield* show(daemon, s1, [], [], undefined, null, undefined, held.place);
        const second = scrollerOf(again.element);
        yield* settled(() => second.scrolled.length === 1);
        second.scroller.dispatchEvent(new Event("touchstart"));
        standAt(rowOf(again.element, one.seq) as HTMLElement, 300);
        yield* daemon.commit([said("another")]);
        yield* idle;
        expect(second.scrolled).toHaveLength(1);
        scroll(second.scroller);
        yield* idle;
        expect(held.kept).toStrictEqual([]);
        second.scroller.scrollTo({ top: -400, behavior: "instant" });
        scroll(second.scroller);
        yield* settled(() => held.kept.length === 1);
        expect(held.kept).toHaveLength(1);

        const jumping = yield* show(
          daemon,
          s1,
          [],
          [],
          undefined,
          null,
          undefined,
          store(null).place,
        );
        const third = scrollerOf(jumping.element);
        yield* jumping.arrive({ seq: 100_000 });
        yield* settled(() => third.scroller.hasAttribute("data-arriving"));
        third.scroller.dispatchEvent(new Event("touchstart"));
        expect(third.scroller.hasAttribute("data-arriving")).toBe(true);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "lands on the row that now lists the message when the kept row changed its key, at the offset it had",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        const [one, two] = [said("one"), said("two")];
        yield* daemon.commit([one, two]);
        const memory = store({
          atEnd: false,
          message: two.seq,
          type: rowTypes.user,
          row: "pending-1",
          offset: 40,
        });
        const { element } = yield* show(
          daemon,
          s1,
          [],
          [],
          undefined,
          null,
          undefined,
          memory.place,
        );
        const { scrolled } = scrollerOf(element);
        yield* settled(() => scrolled.length === 1);
        expect(scrolled[0]?.top).toBeLessThan(0);
        expect(element.querySelector("[data-holding]")?.getAttribute("data-holding")).toBe(
          String(two.seq),
        );
      }).pipe(Effect.scoped),
  );

  it.effect("lets a jump that comes win over the kept place", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      const [one, two] = [said("one"), said("two")];
      yield* daemon.commit([one, two]);
      const memory = store({
        atEnd: false,
        message: one.seq,
        type: rowTypes.user,
        row: String(one.seq),
        offset: 40,
      });
      const { element, arrive } = yield* show(
        daemon,
        s1,
        [],
        [],
        undefined,
        null,
        undefined,
        memory.place,
      );
      const { scrolled } = scrollerOf(element);
      yield* settled(() => scrolled.length === 1);
      const restored = scrolled[0]?.top;
      expect(restored).toBeLessThan(0);
      yield* arrive({ seq: two.seq });
      yield* settled(() => scrolled.length >= 2);
      yield* idle;
      expect(scrolled.slice(1).map(({ top }) => top)).toSatisfy((tops: Array<number>) =>
        tops.every((top) => top === -250),
      );
      expect(rowOf(element, two.seq)?.hasAttribute("data-arrived")).toBe(true);
    }).pipe(Effect.scoped),
  );

  it.effect("looks for the kept row again when the element that held it is replaced", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      const [one, two] = [said("one"), said("two")];
      yield* daemon.commit([one, two]);
      const memory = store({
        atEnd: false,
        message: two.seq,
        type: rowTypes.user,
        row: String(two.seq),
        offset: 40,
      });
      const { element } = yield* show(daemon, s1, [], [], undefined, null, undefined, memory.place);
      const { scrolled } = scrollerOf(element);
      yield* settled(() => scrolled.length === 1);
      const row = rowOf(element, two.seq) as HTMLElement;
      row.replaceWith(row.cloneNode(true));
      yield* settled(() => scrolled.length === 2);
      expect(scrolled[1]).toStrictEqual({ top: -60, behavior: "instant" });
    }).pipe(Effect.scoped),
  );
});
