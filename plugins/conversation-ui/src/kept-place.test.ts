// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";
import { ConversationUi } from "@usepico/conversation-ui/api";
import { s1 } from "@usepico/conversation-ui/testing";
import { UiPlugin } from "@usepico/ui/client";
import { settled } from "@usepico/composer-ui/testing";
import { daemonDouble, idle, said, show } from "../test/conversation.ts";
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

describe("a conversation whose tab kept a place", () => {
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
    "puts the kept row at the offset it stood at, keeps nothing until the person scrolls, and then keeps the row at the top of the view with its offset, and the end once the view is there",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        const [one, two, three] = [said("one"), said("two"), said("three")];
        yield* daemon.commit([one, two, three]);
        const memory = store({ atEnd: false, message: two.seq, offset: 40 });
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
        yield* settled(() => scrolled.length > 0);
        expect(scrolled).toStrictEqual([{ top: -60, behavior: "instant" }]);
        yield* idle;
        expect(memory.kept).toStrictEqual([]);

        const rows = Array.from(
          element.querySelectorAll("[data-seqs]"),
        ) as unknown as Array<HTMLElement>;
        rows.forEach((row, at) => standAt(row, 40 + 40 * at));
        scroll(scroller);
        yield* idle;
        expect(memory.kept).toStrictEqual([]);
        scroller.dispatchEvent(new Event("wheel"));
        scroll(scroller);
        yield* settled(() => memory.kept.length === 1);
        expect(memory.kept).toStrictEqual([
          {
            atEnd: false,
            message: Number(rows[1]?.dataset["seqs"]?.split(" ")[0]),
            offset: 20,
          },
        ]);

        scroller.scrollTo({ top: 0, behavior: "instant" });
        scroll(scroller);
        yield* settled(() => memory.kept.length === 2);
        expect(memory.kept[1]).toStrictEqual({ atEnd: true });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "puts the place back when the element is attached again, and keeps nothing while it has no size",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        const [one, two] = [said("one"), said("two")];
        yield* daemon.commit([one, two]);
        const memory = store({ atEnd: false, message: two.seq, offset: 20 });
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
        scroller.dispatchEvent(new Event("wheel"));
        const top = Array.from(element.querySelectorAll("[data-seqs]")).find(
          (row) =>
            row.getAttribute("data-seqs")?.split(" ").includes(String(two.seq)) === true &&
            row.parentElement?.closest("[data-seqs]") == null,
        );
        standAt(top as unknown as HTMLElement, 60);
        scroller.scrollTo({ top: 0, behavior: "instant" });
        const sized = scroller.getBoundingClientRect.bind(scroller);
        scroller.getBoundingClientRect = () => ({ top: 0, height: 0 }) as DOMRect;
        scroll(scroller);
        yield* idle;
        expect(memory.kept).toStrictEqual([]);
        scroller.getBoundingClientRect = sized;

        scrolled.length = 0;
        scroller.dispatchEvent(new Event("animationstart", { bubbles: true }));
        yield* settled(() => scrolled.length === 1);
        expect(scrolled[0]?.top).toBe(-100);
      }).pipe(Effect.scoped),
  );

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
        const earlier = store({ atEnd: false, message: two.seq, offset: 40 });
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

        const none = store({ atEnd: false, message: one.seq, offset: 40 });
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
        const memory = store({ atEnd: false, message: later.seq, offset: 0 });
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

  it.effect("lets a jump that comes win over the kept place", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      const [one, two] = [said("one"), said("two")];
      yield* daemon.commit([one, two]);
      const memory = store({ atEnd: false, message: one.seq, offset: 40 });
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
      yield* arrive({ seq: two.seq });
      yield* settled(() => scrolled.length > 0);
      yield* idle;
      expect(new Set(scrolled.map(({ top }) => top))).toStrictEqual(new Set([-250]));
      expect(rowOf(element, two.seq)?.hasAttribute("data-arrived")).toBe(true);
    }).pipe(Effect.scoped),
  );

  it.effect("looks for the kept row again when the element that held it is replaced", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      const [one, two] = [said("one"), said("two")];
      yield* daemon.commit([one, two]);
      const memory = store({ atEnd: false, message: two.seq, offset: 40 });
      const { element } = yield* show(daemon, s1, [], [], undefined, null, undefined, memory.place);
      const { scrolled } = scrollerOf(element);
      yield* settled(() => scrolled.length === 1);
      const row = rowOf(element, two.seq) as HTMLElement;
      row.replaceWith(row.cloneNode(true));
      yield* settled(() => scrolled.length === 2);
      expect(scrolled[1]).toStrictEqual({ top: -60, behavior: "instant" });
    }).pipe(Effect.scoped),
  );

  it.effect("keeps the place at once when the page unloads", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      const [one, two] = [said("one"), said("two")];
      yield* daemon.commit([one, two]);
      const memory = store({ atEnd: false, message: one.seq, offset: 0 });
      const { element } = yield* show(daemon, s1, [], [], undefined, null, undefined, memory.place);
      const { scroller, scrolled } = scrollerOf(element);
      yield* settled(() => scrolled.length === 1);
      scroller.dispatchEvent(new Event("wheel"));
      const rows = Array.from(
        element.querySelectorAll("[data-seqs]"),
      ) as unknown as Array<HTMLElement>;
      rows.forEach((row, at) => standAt(row, 40 + 40 * at));
      scroll(scroller);
      dispatchEvent(new Event("beforeunload"));
      expect(memory.kept).toHaveLength(1);
    }).pipe(Effect.scoped),
  );
});
