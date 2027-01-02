// @vitest-environment happy-dom
import { describe, expect, it, vi } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { holding } from "@usepico/conversation-ui/testing";

const viewTop = 100;

// A column-reverse scroller laid out by hand: the column ends at the bottom of the view, lower by what
// is scrolled up and by its negative bottom margin, and each box stacks its children from the top.
const world = (rows: ReadonlyArray<ReadonlyArray<number>>) => {
  const scroller = document.createElement("div");
  const column = document.createElement("ul");
  const heights = new Map<Element, number>();
  const margins = new Map<Element, number>();
  let viewHeight = 600;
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
      top += margins.get(each) ?? 0;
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
  return {
    scroller,
    column,
    row: (at: number) => found(lines[at]),
    p: (at: number, inRow: number) => found(lines[at]?.paragraphs[inRow]),
    writes,
    watched,
    heights,
    margins,
    lay,
    resize: (height: number) => {
      viewHeight = height;
      lay();
      for (const run of sizes) run();
    },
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
    scrollTo: (top: number) => {
      scrollTop = top;
      scroller.dispatchEvent(new Event("scroll"));
      pass(200);
    },
    scrollTopNow: () => scrollTop,
    frame: () => pass(30),
  };
};

// Timers and animation frames are the test's to advance; Effect's sleep, which the hold's idle timer uses,
// runs on setTimeout.
const pass = (millis: number) => vi.advanceTimersByTime(millis);

const found = <A>(value: A | undefined): A => {
  if (value === undefined) throw new Error("no such box");
  return value;
};

const anchoring = (does: boolean) => vi.stubGlobal("CSS", { supports: () => does });

const mounted = (rows: ReadonlyArray<ReadonlyArray<number>>, does = false) =>
  Effect.gen(function* () {
    vi.useFakeTimers({
      toFake: [
        "setTimeout",
        "clearTimeout",
        "requestAnimationFrame",
        "cancelAnimationFrame",
        "performance",
      ],
    });
    anchoring(does);
    const room = world(rows);
    const hold = yield* holding(room.scroller);
    room.observe();
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        vi.unstubAllGlobals();
        vi.useRealTimers();
      }),
    );
    return { ...room, hold };
  });

const tall: ReadonlyArray<ReadonlyArray<number>> = [
  [300, 300, 300],
  [300, 300, 300],
  [300, 300, 300],
  [300, 300, 300],
];

describe("a conversation scrolled up where the browser does not anchor the scroll", () => {
  it.effect(
    "keeps the text being read where it stands when content below it grows or shrinks",
    () =>
      Effect.gen(function* () {
        const w = yield* mounted(tall);
        const reader = w.p(1, 1);
        w.scrollTo(-1_000);
        const stood = w.topOf(reader);
        w.grow(w.p(3, 0), 400);
        expect(w.topOf(reader)).toBeCloseTo(stood, 0);
        expect(w.scrollTopNow()).toBe(-1_400);
        w.grow(w.p(3, 0), -400);
        expect(w.topOf(reader)).toBeCloseTo(stood, 0);
        expect(w.scrollTopNow()).toBe(-1_000);
      }).pipe(Effect.scoped),
  );

  it.effect("scrolls once for one change, however often it looks", () =>
    Effect.gen(function* () {
      const w = yield* mounted(tall);
      w.scrollTo(-1_000);
      w.grow(w.p(3, 0), 400);
      w.grow(w.p(3, 0), 0);
      w.hold.correct();
      expect(w.writes).toStrictEqual([-400]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "moves nothing when content above the text in the middle of the view grows, in the view or not, as the column keeps the distance from its end",
    () =>
      Effect.gen(function* () {
        const w = yield* mounted(tall);
        w.scrollTo(-1_000);
        w.grow(w.p(0, 0), 400);
        w.grow(w.p(2, 0), 400);
        expect(w.writes).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect("follows the end of the conversation instead of holding it", () =>
    Effect.gen(function* () {
      const w = yield* mounted(tall);
      w.scrollTo(-1_000);
      w.scrollTo(-0.5);
      w.grow(w.p(3, 2), 400);
      expect(w.writes).toStrictEqual([]);
    }).pipe(Effect.scoped),
  );

  it.effect("keeps the place when markdown draws the paragraph being read anew", () =>
    Effect.gen(function* () {
      const w = yield* mounted(tall);
      w.scrollTo(-1_000);
      const row = w.row(2);
      const stood = w.topOf(row.item);
      for (const paragraph of row.paragraphs) w.replace(paragraph);
      w.grow(w.p(3, 0), 400);
      expect(w.topOf(row.item)).toBeCloseTo(stood, 0);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "holds a pressed step button instead of the text, without adding the two corrections",
    () =>
      Effect.gen(function* () {
        const w = yield* mounted(tall);
        w.scrollTo(-1_000);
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

  it.effect("counts a scroll the person made in the same frame as the change", () =>
    Effect.gen(function* () {
      const w = yield* mounted(tall);
      w.scrollTo(-1_000);
      const reader = w.p(2, 1);
      w.scrollSync(-1_100);
      const stood = w.topOf(reader);
      w.grow(w.p(3, 0), 400);
      expect(w.topOf(reader)).toBeCloseTo(stood, 0);
      expect(w.column.style.marginBottom).toBe("-400px");
      pass(250);
      expect(w.topOf(reader)).toBeCloseTo(stood, 0);
      expect(w.writes).toStrictEqual([-400]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "does not take a text for the one being read after the change it has not corrected yet",
    () =>
      Effect.gen(function* () {
        const w = yield* mounted(tall);
        w.scrollTo(-1_000);
        const reader = w.p(2, 1);
        const stood = w.topOf(reader);
        w.scrollSync(-1_000);
        w.growQuietly(w.p(3, 0), 400);
        w.frame();
        w.observe();
        expect(w.topOf(reader)).toBeCloseTo(stood, 0);
      }).pipe(Effect.scoped),
  );

  it.effect("watches the column that replaces the one it watched", () =>
    Effect.gen(function* () {
      const w = yield* mounted(tall);
      const again = document.createElement("ul");
      w.column.replaceWith(again);
      yield* Effect.promise(() => new Promise((done) => queueMicrotask(() => done(undefined))));
      expect(w.watched.has(again)).toBe(true);
      expect(w.watched.has(w.column)).toBe(false);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "never writes the scroll while the person scrolls, moves the column instead and scrolls once the scroll is idle",
    () =>
      Effect.gen(function* () {
        const w = yield* mounted(tall);
        const reader = w.p(1, 1);
        w.scrollTo(-1_000);
        const stood = w.topOf(reader);
        w.scrollSync(-1_050);
        w.grow(w.p(3, 0), 400);
        expect(w.writes).toStrictEqual([]);
        expect(w.column.style.marginBottom).toBe("-400px");
        expect(w.topOf(reader)).toBeCloseTo(stood + 50, 0);
        pass(250);
        expect(w.column.style.marginBottom).toBe("");
        expect(w.writes).toStrictEqual([-400]);
        expect(w.topOf(reader)).toBeCloseTo(stood + 50, 0);
      }).pipe(Effect.scoped),
  );

  it.effect("stays in the scroll for 150 ms after each step of it", () =>
    Effect.gen(function* () {
      const w = yield* mounted(tall);
      w.scrollTo(-1_000);
      w.scrollSync(-1_050);
      pass(100);
      w.scrollSync(-1_100);
      pass(100);
      w.grow(w.p(3, 0), 400);
      expect(w.writes).toStrictEqual([]);
      pass(250);
      expect(w.writes).toStrictEqual([-400]);
    }).pipe(Effect.scoped),
  );

  it.effect("does not take its own scroll for the person's", () =>
    Effect.gen(function* () {
      const w = yield* mounted(tall);
      w.scrollTo(-1_000);
      w.grow(w.p(3, 0), 400);
      w.scroller.dispatchEvent(new Event("scroll"));
      w.grow(w.p(3, 0), 100);
      expect(w.writes).toStrictEqual([-400, -100]);
      expect(w.column.style.marginBottom).toBe("");
    }).pipe(Effect.scoped),
  );

  it.effect("gives the end back when the person scrolls to it with the column moved", () =>
    Effect.gen(function* () {
      const w = yield* mounted(tall);
      w.scrollTo(-1_000);
      w.scrollSync(-1_050);
      w.grow(w.p(3, 0), 400);
      expect(w.column.style.marginBottom).toBe("-400px");
      w.scrollSync(0);
      expect(w.column.style.marginBottom).toBe("");
    }).pipe(Effect.scoped),
  );
});

describe("a reader with no row held, while content below grows", () => {
  it.effect(
    "counts a scroll that ends exactly where an earlier write started, once the person has scrolled elsewhere",
    () =>
      Effect.gen(function* () {
        const w = yield* mounted(tall);
        const reader = w.p(1, 1);
        w.scrollTo(-1_000);
        for (let i = 0; i < 3; i++) w.grow(w.p(3, 0), 50);
        expect(w.writes).toStrictEqual([-50, -50, -50]);
        w.scrollTo(-1_300);
        w.scrollTo(-1_050);
        const stood = w.topOf(reader);
        w.grow(w.p(3, 0), 50);
        expect(w.topOf(reader)).toBeCloseTo(stood, 0);
      }).pipe(Effect.scoped),
  );
});

describe("a conversation in a browser that anchors the scroll itself", () => {
  it.effect(
    "scrolls nothing, as a second correction would move the text by the change the other way",
    () =>
      Effect.gen(function* () {
        const w = yield* mounted(tall, true);
        w.scrollTo(-1_000);
        w.grow(w.p(3, 0), 400);
        expect(w.writes).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "corrects a step button it holds by writing the scroll at once, with no column move to undo, whatever the scroll does",
    () =>
      Effect.gen(function* () {
        const w = yield* mounted(tall, true);
        w.scrollTo(-1_000);
        w.scrollSync(-1_050);
        const button = w.p(2, 2);
        const stood = w.topOf(button);
        w.hold.step(button);
        w.grow(w.p(3, 0), 400);
        expect(w.writes).toStrictEqual([-400]);
        expect(w.column.style.marginBottom).toBe("");
        w.hold.step(null);
        pass(250);
        expect(w.writes).toStrictEqual([-400]);
        expect(w.topOf(button)).toBeCloseTo(stood, 0);
      }).pipe(Effect.scoped),
  );
});

describe("a conversation scrolled up where the browser does not anchor, and the hold is let go", () => {
  it.effect("keeps the first change after a press on plain text, which lets go of a step", () =>
    Effect.gen(function* () {
      const w = yield* mounted(tall);
      w.scrollTo(-1_000);
      const reader = w.p(1, 1);
      const stood = w.topOf(reader);
      w.hold.step(null);
      w.grow(w.p(3, 0), 400);
      expect(w.topOf(reader)).toBeCloseTo(stood, 0);
    }).pipe(Effect.scoped),
  );

  it.effect("scrolls to a row placed after a step button was pressed", () =>
    Effect.gen(function* () {
      const w = yield* mounted(tall, true);
      w.scrollTo(-1_000);
      w.hold.step(w.p(2, 2));
      w.hold.place(w.row(3).item);
      expect(w.writes.length).toBeGreaterThan(0);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "puts a row with its top 40 px above the view's top and keeps it there while rows above and below grow, and writes nothing while the view has no size",
    () =>
      Effect.gen(function* () {
        const w = yield* mounted(tall, true);
        const row = w.row(2).item;
        w.resize(0);
        w.hold.place(row, { offset: 40 });
        expect(w.writes).toStrictEqual([]);
        w.resize(600);
        expect(w.topOf(row)).toBeCloseTo(viewTop - 40, 0);
        w.grow(w.p(3, 0), 400);
        w.grow(w.p(0, 0), 250);
        expect(w.topOf(row)).toBeCloseTo(viewTop - 40, 0);
      }).pipe(Effect.scoped),
  );

  it.effect("puts a row at the top of the view when its offset is more than the row is tall", () =>
    Effect.gen(function* () {
      const w = yield* mounted(
        [
          [100, 100],
          [100, 100],
          [100, 100],
        ],
        true,
      );
      const row = w.row(1).item;
      w.hold.place(row, { offset: 2_000 });
      expect(w.topOf(row)).toBeCloseTo(viewTop, 0);
    }).pipe(Effect.scoped),
  );

  it.effect("keeps the first change after a place is let go", () =>
    Effect.gen(function* () {
      const w = yield* mounted(tall);
      w.scrollTo(-1_000);
      const reader = w.p(1, 1);
      const stood = w.topOf(reader);
      w.hold.place(null);
      w.grow(w.p(3, 0), 400);
      expect(w.topOf(reader)).toBeCloseTo(stood, 0);
    }).pipe(Effect.scoped),
  );

  it.effect("keeps the first change after the second a step button was held", () =>
    Effect.gen(function* () {
      const w = yield* mounted(tall);
      w.scrollTo(-1_000);
      w.hold.step(w.p(2, 2));
      pass(1_100);
      const reader = w.p(1, 1);
      const stood = w.topOf(reader);
      w.grow(w.p(3, 0), 400);
      expect(w.topOf(reader)).toBeCloseTo(stood, 0);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps the text where it is when a touch lets go of the hold between a change and the end of the scroll",
    () =>
      Effect.gen(function* () {
        const w = yield* mounted(tall);
        w.scrollTo(-1_000);
        const reader = w.p(1, 1);
        vi.stubGlobal("requestAnimationFrame", () => 0);
        w.scrollSync(-1_050);
        const stood = w.topOf(reader);
        w.grow(w.p(3, 0), 400);
        w.hold.step(null);
        pass(250);
        expect(w.column.style.marginBottom).toBe("");
        expect(w.writes).toStrictEqual([-400]);
        expect(w.topOf(reader)).toBeCloseTo(stood, 0);
      }).pipe(Effect.scoped),
  );

  it.effect("does not move the column back when the scroll reaches the end before it is idle", () =>
    Effect.gen(function* () {
      const w = yield* mounted(tall);
      w.scrollTo(-1_000);
      w.scrollSync(-1_050);
      w.grow(w.p(3, 0), 400);
      w.scrollSync(-0.5);
      pass(250);
      expect(w.writes).toStrictEqual([]);
      expect(w.column.style.marginBottom).toBe("");
    }).pipe(Effect.scoped),
  );

  it.effect(
    "leaves the text where it stands when the view changes height, as the scroller keeps the distance from its bottom edge",
    () =>
      Effect.gen(function* () {
        const w = yield* mounted(tall);
        w.scrollTo(-1_000);
        const stood = w.topOf(w.p(1, 1));
        w.resize(300);
        expect(w.topOf(w.p(1, 1))).toBeCloseTo(stood - 300, 0);
        w.resize(600);
        expect(w.topOf(w.p(1, 1))).toBeCloseTo(stood, 0);
        expect(w.writes).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect("holds the box that holds text of its own, not an inline box below the middle", () =>
    Effect.gen(function* () {
      const w = yield* mounted(tall);
      const paragraph = w.p(1, 1);
      paragraph.append("words ");
      const inline = document.createElement("strong");
      paragraph.append(inline);
      w.heights.set(inline, 50);
      w.margins.set(inline, 280);
      w.lay();
      w.scrollTo(-2_000);
      const stood = w.topOf(paragraph);
      w.heights.set(paragraph, 700);
      w.margins.set(inline, 680);
      w.lay();
      w.observe();
      expect(w.topOf(paragraph)).toBeCloseTo(stood, 0);
    }).pipe(Effect.scoped),
  );
  it.effect(
    "does not take the scroll event of its own write, sent with a position from before the write, for the person scrolling",
    () =>
      Effect.gen(function* () {
        const w = yield* mounted(tall);
        const row = w.row(3).item;
        w.scrollTo(-1_000);
        w.hold.place(row, { offset: 40 });
        const first = w.scrollTopNow();
        expect(first).not.toBe(-1_000);
        w.grow(w.p(3, 0), 100);
        const second = w.scrollTopNow();
        expect(second).not.toBe(first);
        w.scrollSync(-1_000);
        expect(w.hold.away()).toBe(false);
        w.grow(w.p(3, 0), 100);
        expect(w.column.style.marginBottom).toBe("");
        w.scrollSync(first);
        expect(w.hold.away()).toBe(false);
        const written = w.scrollTopNow();
        w.scrollSync(written);
        expect(w.hold.away()).toBe(false);
        w.scrollSync(written + 300);
        expect(w.hold.away()).toBe(true);
      }).pipe(Effect.scoped),
  );
});
