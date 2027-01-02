// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";
import { rowTypes } from "@usepico/conversation-ui/api";
import { s1 } from "@usepico/conversation-ui/testing";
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
        const memory = store({
          atEnd: false,
          message: two.seq,
          type: rowTypes.user,
          row: String(two.seq),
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
            type: rows[1]?.dataset["type"],
            row: rows[1]?.dataset["key"],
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
        const memory = store({
          atEnd: false,
          message: two.seq,
          type: rowTypes.user,
          row: String(two.seq),
          offset: 20,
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
        scroller.dispatchEvent(new Event("animationstart", { bubbles: true }));
        yield* settled(() => scrolled.length === 1);
        expect(scrolled[0]?.top).toBe(-100);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "does not put the kept place back for the animation of the mount when the person scrolled before it came",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        const [one, two] = [said("one"), said("two")];
        yield* daemon.commit([one, two]);
        const memory = store({
          atEnd: false,
          message: two.seq,
          type: rowTypes.user,
          row: String(two.seq),
          offset: 20,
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
        scroller.dispatchEvent(new Event("wheel"));
        scrolled.length = 0;
        scroller.dispatchEvent(new Event("animationstart", { bubbles: true }));
        yield* idle;
        expect(scrolled).toStrictEqual([]);

        scroller.dispatchEvent(new Event("animationstart", { bubbles: true }));
        yield* settled(() => scrolled.length === 1);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "puts back the row with the kept type and key when several rows list the seq, and lands on the last row at or before the seq when that row is gone",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        const answer = reply(1_000, [
          { type: "text", text: "First part." },
          { type: "call", id: "call1", name: "bash", input: { command: "ls" } },
          { type: "text", text: "Last part." },
        ]);
        yield* daemon.commit([said("list them"), answer]);
        HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
          if (!this.hasAttribute("data-seqs")) return rectOf.call(this);
          return this.getAttribute("data-key")?.endsWith(":2") === true
            ? ({ top: 500, bottom: 540, height: 40 } as DOMRect)
            : ({ top: 0, bottom: 100, height: 100 } as DOMRect);
        };
        const last = store({
          atEnd: false,
          message: answer.seq,
          type: rowTypes.assistant,
          row: `${answer.seq}:2`,
          offset: 10,
        });
        const shown = yield* show(daemon, s1, [], [], undefined, null, undefined, last.place);
        const { scrolled } = scrollerOf(shown.element);
        yield* settled(() => scrolled.length === 1);
        expect(scrolled).toStrictEqual([{ top: 410, behavior: "instant" }]);

        const folded = store({
          atEnd: false,
          message: answer.seq,
          type: rowTypes.assistant,
          row: "folded",
          offset: 10,
        });
        const again = yield* show(daemon, s1, [], [], undefined, null, undefined, folded.place);
        const { scroller: second, scrolled: first } = scrollerOf(again.element);
        yield* settled(
          () => !second.hasAttribute("data-arriving") && rowOf(again.element, answer.seq) !== null,
        );
        expect(second.hasAttribute("data-arriving")).toBe(false);
        expect(second.getAttribute("data-holding")).toBe(String(answer.seq));
        expect(first.length).toBeGreaterThan(0);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "ends the hold at a scroll that moved the view off the place, and keeps it at one that left the row on its aim",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        const [one, two] = [said("one"), said("two")];
        yield* daemon.commit([one, two]);
        const memory = store({
          atEnd: false,
          message: two.seq,
          type: rowTypes.user,
          row: String(two.seq),
          offset: 20,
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
        const row = rowOf(element, two.seq) as HTMLElement;
        const attach = () => scroller.append(document.createElement("i"));

        standAt(row, 80);
        scroller.scrollTo({ top: -300, behavior: "instant" });
        standAt(row, 80);
        scroll(scroller);
        standAt(row, 200);
        attach();
        yield* settled(() => scrolled.length === 4);
        expect(scrolled.at(-1)?.top).toBe(120);

        scroller.scrollTo({ top: -900, behavior: "instant" });
        scroll(scroller);
        const writes = scrolled.length;
        standAt(row, 200);
        attach();
        yield* idle;
        expect(scrolled).toHaveLength(writes);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "names a row without seqs at the top of the view by its type and key, with the message of the row before it",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        const [one, two] = [said("one"), said("two")];
        yield* daemon.commit([one, two]);
        const memory = store(null);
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
        yield* settled(() => rowOf(element, two.seq) !== null);
        const rows = Array.from(
          element.querySelectorAll("[data-seqs]"),
        ) as unknown as Array<HTMLElement>;
        const pending = document.createElement("li");
        pending.setAttribute("data-seqs", "");
        pending.setAttribute("data-type", "plugin/note");
        pending.setAttribute("data-key", "pending");
        rows[1]?.after(pending);
        scroller.scrollTo({ top: -50, behavior: "instant" });
        standAt(rows[0] as HTMLElement, 0);
        standAt(rows[1] as HTMLElement, 50);
        standAt(pending, 90);
        scroll(scroller);
        yield* settled(() => memory.kept.length === 1);
        expect(memory.kept).toStrictEqual([
          { atEnd: false, message: two.seq, type: "plugin/note", row: "pending", offset: 10 },
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect("ends the hold before it keeps the place of the scroll that ended it", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      const [one, two] = [said("one"), said("two")];
      yield* daemon.commit([one, two]);
      const memory = store({
        atEnd: false,
        message: two.seq,
        type: rowTypes.user,
        row: String(two.seq),
        offset: 20,
      });
      const { element } = yield* show(daemon, s1, [], [], undefined, null, undefined, memory.place);
      const { scroller, scrolled } = scrollerOf(element);
      yield* settled(() => scrolled.length === 1);
      const rows = Array.from(
        element.querySelectorAll("[data-seqs]"),
      ) as unknown as Array<HTMLElement>;
      standAt(rows[0] as HTMLElement, -40);
      standAt(rows[1] as HTMLElement, 0);
      scroller.scrollTo({ top: -300, behavior: "instant" });
      scroll(scroller);
      expect(memory.kept).toHaveLength(1);
    }).pipe(Effect.scoped),
  );

  it.effect("keeps the place in the scroll event itself, before the next frame", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      const [one, two] = [said("one"), said("two")];
      yield* daemon.commit([one, two]);
      const memory = store({
        atEnd: false,
        message: one.seq,
        type: rowTypes.user,
        row: String(one.seq),
        offset: 0,
      });
      const { element } = yield* show(daemon, s1, [], [], undefined, null, undefined, memory.place);
      const { scroller, scrolled } = scrollerOf(element);
      yield* settled(() => scrolled.length === 1);
      scroller.dispatchEvent(new Event("wheel"));
      const rows = Array.from(
        element.querySelectorAll("[data-seqs]"),
      ) as unknown as Array<HTMLElement>;
      rows.forEach((row, at) => standAt(row, 40 + 40 * at));
      scroll(scroller);
      expect(memory.kept).toHaveLength(1);
    }).pipe(Effect.scoped),
  );

  it.effect("keeps the place at once when the page unloads with a scroll on its way", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      const [one, two] = [said("one"), said("two")];
      yield* daemon.commit([one, two]);
      const memory = store({
        atEnd: false,
        message: one.seq,
        type: rowTypes.user,
        row: String(one.seq),
        offset: 0,
      });
      const { element } = yield* show(daemon, s1, [], [], undefined, null, undefined, memory.place);
      const { scroller, scrolled } = scrollerOf(element);
      yield* settled(() => scrolled.length === 1);
      scroller.dispatchEvent(new Event("wheel"));
      const rows = Array.from(
        element.querySelectorAll("[data-seqs]"),
      ) as unknown as Array<HTMLElement>;
      rows.forEach((row, at) => standAt(row, 40 + 40 * at));
      dispatchEvent(new Event("beforeunload"));
      expect(memory.kept).toHaveLength(1);
    }).pipe(Effect.scoped),
  );
});
