// @vitest-environment happy-dom
import { describe, expect, it, vi } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { type Hold, holding } from "./ui/scroll/hold.ts";

const viewTop = 100;
const viewHeight = 600;

// A column-reverse scroller laid out by hand: the column ends at the bottom of the view, lower by what
// is scrolled up and by its negative bottom margin, and each box stacks its children from the top.
const world = (rows: ReadonlyArray<ReadonlyArray<number>>) => {
  const scroller = document.createElement("div");
  const column = document.createElement("ul");
  const heights = new Map<Element, number>();
  const lines = rows.map((row) => {
    const item = document.createElement("li");
    const paragraphs = row.map((height) => {
      const paragraph = document.createElement("p");
      heights.set(paragraph, height);
      item.append(paragraph);
      return paragraph;
    });
    column.append(item);
    return { item, paragraphs };
  });
  scroller.append(column);
  document.body.append(scroller);
  const heightOf = (element: Element): number =>
    heights.get(element) ??
    Array.from(element.children).reduce((sum, each) => sum + heightOf(each), 0);
  let scrollTop = 0;
  const margin = () => -Number.parseFloat(column.style.marginBottom || "0");
  const topOf = (element: Element): number => {
    if (element === scroller) return viewTop;
    if (element === column) return viewTop + viewHeight - scrollTop + margin() - heightOf(column);
    const parent = element.parentElement as Element;
    let top = topOf(parent);
    for (const each of parent.children) {
      if (each === element) break;
      top += heightOf(each);
    }
    return top;
  };
  const rect = (element: Element) => () =>
    ({
      top: element === scroller ? viewTop : topOf(element),
      bottom: element === scroller ? viewTop + viewHeight : topOf(element) + heightOf(element),
      height: element === scroller ? viewHeight : heightOf(element),
    }) as DOMRect;
  const all = () => [scroller, column, ...column.querySelectorAll("*")];
  const lay = () => {
    for (const element of all()) element.getBoundingClientRect = rect(element);
  };
  lay();
  const writes: Array<number> = [];
  Object.defineProperty(scroller, "scrollTop", {
    get: () => scrollTop,
  });
  scroller.scrollTo = ((options: { top: number }) => {
    writes.push(options.top - scrollTop);
    scrollTop = options.top;
  }) as never;
  const sizes: Array<() => void> = [];
  const watched = new Set<Element>();
  class SizeDouble {
    constructor(run: () => void) {
      sizes.push(run);
    }
    observe(element: Element) {
      watched.add(element);
    }
    unobserve(element: Element) {
      watched.delete(element);
    }
    disconnect() {}
  }
  vi.stubGlobal("ResizeObserver", SizeDouble);
  const frame = () => Effect.runPromise(Effect.sleep(30));
  return {
    scroller,
    column,
    row: (at: number) => found(lines[at]),
    p: (at: number, inRow: number) => found(lines[at]?.paragraphs[inRow]),
    writes,
    watched,
    observe: () => {
      for (const run of sizes) run();
    },
    topOf,
    grow: (element: Element, by: number) => {
      heights.set(element, heightOf(element) + by);
      lay();
      for (const run of sizes) run();
    },
    replace: (element: Element) => {
      const again = document.createElement("p");
      heights.set(again, heightOf(element));
      element.replaceWith(again);
      lay();
      return again;
    },
    growQuietly: (element: Element, by: number) => {
      heights.set(element, heightOf(element) + by);
      lay();
    },
    scrollSync: (top: number) => {
      scrollTop = top;
      scroller.dispatchEvent(new Event("scroll"));
    },
    scrollTo: async (top: number) => {
      scrollTop = top;
      scroller.dispatchEvent(new Event("scroll"));
      await Effect.runPromise(Effect.sleep(200));
    },
    scrollTopNow: () => scrollTop,
    frame,
  };
};

const found = <A>(value: A | undefined): A => {
  if (value === undefined) throw new Error("no such box");
  return value;
};

const anchoring = (does: boolean) => vi.stubGlobal("CSS", { supports: () => does });

const mounted = (rows: ReadonlyArray<ReadonlyArray<number>>, does = false) =>
  Effect.gen(function* () {
    anchoring(does);
    const room = world(rows);
    const hold = yield* holding(room.scroller);
    room.observe();
    yield* Effect.addFinalizer(() => Effect.sync(() => vi.unstubAllGlobals()));
    return { ...room, hold: hold as Hold };
  });

const tall: ReadonlyArray<ReadonlyArray<number>> = [
  [300, 300, 300],
  [300, 300, 300],
  [300, 300, 300],
  [300, 300, 300],
];

describe("a conversation scrolled up where the browser does not anchor the scroll", () => {
  it.live("keeps the text being read where it stands when content below it grows or shrinks", () =>
    Effect.gen(function* () {
      const w = yield* mounted(tall);
      const reader = w.p(1, 1);
      yield* Effect.promise(() => w.scrollTo(-1_000));
      const stood = w.topOf(reader);
      w.grow(w.p(3, 0), 400);
      expect(w.topOf(reader)).toBeCloseTo(stood, 0);
      expect(w.scrollTopNow()).toBe(-1_400);
      w.grow(w.p(3, 0), -400);
      expect(w.topOf(reader)).toBeCloseTo(stood, 0);
      expect(w.scrollTopNow()).toBe(-1_000);
    }).pipe(Effect.scoped),
  );

  it.live("scrolls once for one change, however often it looks", () =>
    Effect.gen(function* () {
      const w = yield* mounted(tall);
      yield* Effect.promise(() => w.scrollTo(-1_000));
      w.grow(w.p(3, 0), 400);
      w.grow(w.p(3, 0), 0);
      w.hold.correct();
      expect(w.writes).toStrictEqual([-400]);
    }).pipe(Effect.scoped),
  );

  it.live(
    "moves nothing when content above the text in the middle of the view grows, in the view or not, as the column keeps the distance from its end",
    () =>
      Effect.gen(function* () {
        const w = yield* mounted(tall);
        yield* Effect.promise(() => w.scrollTo(-1_000));
        w.grow(w.p(0, 0), 400);
        w.grow(w.p(2, 0), 400);
        expect(w.writes).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );

  it.live("follows the end of the conversation instead of holding it", () =>
    Effect.gen(function* () {
      const w = yield* mounted(tall);
      yield* Effect.promise(() => w.scrollTo(-1_000));
      yield* Effect.promise(() => w.scrollTo(-0.5));
      w.grow(w.p(3, 2), 400);
      expect(w.writes).toStrictEqual([]);
    }).pipe(Effect.scoped),
  );

  it.live("keeps the place when markdown draws the paragraph being read anew", () =>
    Effect.gen(function* () {
      const w = yield* mounted(tall);
      yield* Effect.promise(() => w.scrollTo(-1_000));
      const row = w.row(2);
      const stood = w.topOf(row.item);
      for (const paragraph of row.paragraphs) w.replace(paragraph);
      w.grow(w.p(3, 0), 400);
      expect(w.topOf(row.item)).toBeCloseTo(stood, 0);
    }).pipe(Effect.scoped),
  );

  it.live(
    "holds a pressed step button instead of the text, without adding the two corrections",
    () =>
      Effect.gen(function* () {
        const w = yield* mounted(tall);
        yield* Effect.promise(() => w.scrollTo(-1_000));
        const button = w.p(2, 2);
        const stood = w.topOf(button);
        w.hold.step(button);
        w.grow(w.p(3, 0), 400);
        expect(w.topOf(button)).toBeCloseTo(stood, 0);
        expect(w.writes).toStrictEqual([-400]);
        w.grow(w.p(2, 1), 100);
        expect(w.writes).toStrictEqual([-400]);
      }).pipe(Effect.scoped),
  );

  it.live("counts a scroll the person made in the same frame as the change", () =>
    Effect.gen(function* () {
      const w = yield* mounted(tall);
      yield* Effect.promise(() => w.scrollTo(-1_000));
      const reader = w.p(2, 1);
      w.scrollSync(-1_100);
      const stood = w.topOf(reader);
      w.grow(w.p(3, 0), 400);
      expect(w.topOf(reader)).toBeCloseTo(stood, 0);
      expect(w.column.style.marginBottom).toBe("-400px");
      yield* Effect.sleep(250);
      expect(w.topOf(reader)).toBeCloseTo(stood, 0);
      expect(w.writes).toStrictEqual([-400]);
    }).pipe(Effect.scoped),
  );

  it.live(
    "does not take a text for the one being read after the change it has not corrected yet",
    () =>
      Effect.gen(function* () {
        const w = yield* mounted(tall);
        yield* Effect.promise(() => w.scrollTo(-1_000));
        const reader = w.p(2, 1);
        const stood = w.topOf(reader);
        w.scrollSync(-1_000);
        w.growQuietly(w.p(3, 0), 400);
        yield* Effect.promise(() => w.frame());
        w.observe();
        expect(w.topOf(reader)).toBeCloseTo(stood, 0);
      }).pipe(Effect.scoped),
  );

  it.live("watches the column that replaces the one it watched", () =>
    Effect.gen(function* () {
      const w = yield* mounted(tall);
      const again = document.createElement("ul");
      w.column.replaceWith(again);
      yield* Effect.promise(() => w.frame());
      expect(w.watched.has(again)).toBe(true);
      expect(w.watched.has(w.column)).toBe(false);
    }).pipe(Effect.scoped),
  );

  it.live(
    "never writes the scroll while the person scrolls, moves the column instead and scrolls once the scroll is idle",
    () =>
      Effect.gen(function* () {
        const w = yield* mounted(tall);
        const reader = w.p(1, 1);
        yield* Effect.promise(() => w.scrollTo(-1_000));
        const stood = w.topOf(reader);
        w.scrollSync(-1_050);
        w.grow(w.p(3, 0), 400);
        expect(w.writes).toStrictEqual([]);
        expect(w.column.style.marginBottom).toBe("-400px");
        expect(w.topOf(reader)).toBeCloseTo(stood + 50, 0);
        yield* Effect.sleep(250);
        expect(w.column.style.marginBottom).toBe("");
        expect(w.writes).toStrictEqual([-400]);
        expect(w.topOf(reader)).toBeCloseTo(stood + 50, 0);
      }).pipe(Effect.scoped),
  );

  it.live("stays in the scroll for 150 ms after each step of it", () =>
    Effect.gen(function* () {
      const w = yield* mounted(tall);
      yield* Effect.promise(() => w.scrollTo(-1_000));
      w.scrollSync(-1_050);
      yield* Effect.sleep(100);
      w.scrollSync(-1_100);
      yield* Effect.sleep(100);
      w.grow(w.p(3, 0), 400);
      expect(w.writes).toStrictEqual([]);
      yield* Effect.sleep(250);
      expect(w.writes).toStrictEqual([-400]);
    }).pipe(Effect.scoped),
  );

  it.live("does not take its own scroll for the person's", () =>
    Effect.gen(function* () {
      const w = yield* mounted(tall);
      yield* Effect.promise(() => w.scrollTo(-1_000));
      w.grow(w.p(3, 0), 400);
      w.scroller.dispatchEvent(new Event("scroll"));
      w.grow(w.p(3, 0), 100);
      expect(w.writes).toStrictEqual([-400, -100]);
      expect(w.column.style.marginBottom).toBe("");
    }).pipe(Effect.scoped),
  );

  it.live("gives the end back when the person scrolls to it with the column moved", () =>
    Effect.gen(function* () {
      const w = yield* mounted(tall);
      yield* Effect.promise(() => w.scrollTo(-1_000));
      w.scrollSync(-1_050);
      w.grow(w.p(3, 0), 400);
      expect(w.column.style.marginBottom).toBe("-400px");
      w.scrollSync(0);
      expect(w.column.style.marginBottom).toBe("");
    }).pipe(Effect.scoped),
  );
});

describe("a conversation in a browser that anchors the scroll itself", () => {
  it.live(
    "scrolls nothing, as a second correction would move the text by the change the other way",
    () =>
      Effect.gen(function* () {
        const w = yield* mounted(tall, true);
        yield* Effect.promise(() => w.scrollTo(-1_000));
        w.grow(w.p(3, 0), 400);
        expect(w.writes).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );

  it.live("still moves the column while the person scrolls, for a step button it holds", () =>
    Effect.gen(function* () {
      const w = yield* mounted(tall, true);
      yield* Effect.promise(() => w.scrollTo(-1_000));
      w.scrollSync(-1_050);
      w.hold.step(w.p(2, 2));
      w.grow(w.p(3, 0), 400);
      expect(w.writes).toStrictEqual([]);
      expect(w.column.style.marginBottom).toBe("-400px");
    }).pipe(Effect.scoped),
  );
});
