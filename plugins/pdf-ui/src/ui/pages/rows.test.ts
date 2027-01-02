import { describe, expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";
import { property, withRerunHint } from "@usepico/kernel/testing";
import { gap, Rows, type Size } from "@usepico/pdf-ui/testing";

const rowsOf = (sizes: ReadonlyArray<Size>, space: number, ratio: number) => {
  const rows = new Rows();
  rows.fit(space, ratio);
  for (const size of sizes) rows.add(size);
  return rows;
};

const boxes = (rows: Rows) => Array.from({ length: rows.count }, (_, page) => rows.box(page));

describe("the pages of a PDF under each other", () => {
  it("each fill the width and keep their shape, with a gap around them", () => {
    const rows = rowsOf(
      [
        { width: 600, height: 800 },
        { width: 1000, height: 500 },
      ],
      624,
      1,
    );
    expect(boxes(rows)).toStrictEqual([
      { top: 12, width: 600, height: 800 },
      { top: 824, width: 600, height: 300 },
    ]);
    expect(rows.height).toBe(1136);
  });

  it("are a whole number of device pixels wide and high on a screen of three to a CSS pixel", () => {
    const rows = rowsOf([{ width: 612, height: 792 }], 390.4, 3);
    const box = rows.box(0);
    for (const length of [box?.width ?? 0, box?.height ?? 0])
      expect(length * 3).toBeCloseTo(Math.round(length * 3), 9);
    expect(box?.width).toBeCloseTo(366.333, 2);
  });

  it.each([
    [0, 0],
    [-10, 20],
    [Number.NaN, 792],
    [612, Number.POSITIVE_INFINITY],
  ])("are shown as US Letter when the PDF gives the size %j by %j", (width, height) => {
    expect(rowsOf([{ width, height }], 636, 1).box(0)?.height).toBe(792);
  });

  it("of 1,000,000 points keep a height that a scroller can show", () => {
    const rows = rowsOf(
      [
        { width: 1_000_000, height: 1_000_000 },
        { width: 1, height: 1_000_000 },
        { width: 1_000_000, height: 1 },
      ],
      824,
      2,
    );
    expect(boxes(rows).map((box) => box?.height)).toStrictEqual([800, 160_000, 96]);
  });

  it("stay where they are when later ones are added", () => {
    const rows = rowsOf([{ width: 600, height: 800 }], 624, 1);
    const before = rows.box(0);
    rows.add({ width: 20, height: 900 });
    expect(rows.box(0)).toStrictEqual(before);
  });

  it("between two heights are those at least partly there", () => {
    const rows = rowsOf(
      Array.from({ length: 50 }, () => ({ width: 100, height: 100 })),
      124,
      1,
    );
    expect(rows.between(0, 112)).toStrictEqual([0]);
    expect(rows.between(111, 125)).toStrictEqual([0, 1]);
    expect(rows.between(112, 124)).toStrictEqual([]);
    expect(rows.between(5500, 9000)).toStrictEqual([49]);
    expect(new Rows().between(0, 100)).toStrictEqual([]);
  });
});

const Case = Schema.Struct({
  sizes: Schema.Array(
    Schema.Struct({
      width: Schema.Int.check(Schema.isBetween({ minimum: -5, maximum: 2000 })),
      height: Schema.Int.check(Schema.isBetween({ minimum: -5, maximum: 2000 })),
    }),
  ).check(Schema.isMinLength(1), Schema.isMaxLength(40)),
  space: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 2000 })),
  next: Schema.Int.check(Schema.isBetween({ minimum: 200, maximum: 2000 })),
  ratio: Schema.Literals([1, 1.25, 2, 3]),
  scrolled: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1000 })),
});

describe("the place of a reader", () => {
  it.prop(
    "is the same page and part of it after the width changed, and back at the same height when it changed back",
    [Case],
    withRerunHint(([{ sizes, space, next, ratio, scrolled }]) => {
      const rows = rowsOf(sizes, space, ratio);
      const top = (rows.height * scrolled) / 1000;
      const place = rows.placeAt(top);
      rows.fit(next, 1);
      const moved = rows.placeAt(rows.topOf(place) + 1e-6);
      if (rows.topOf(place) > 0 && place.part >= 0 && place.part < 1)
        expect(moved.page).toBe(place.page);
      rows.fit(space, ratio);
      expect(rows.topOf(place)).toBeCloseTo(top, 6);
    }),
    property({ runs: 100, dailyRuns: 2_000, size: 30 }),
  );

  it("is below the last page when the document has become shorter", () => {
    const rows = rowsOf([{ width: 100, height: 100 }], 124, 1);
    expect(rows.topOf({ page: 7, part: 0.5 })).toBe(gap + 100 + gap);
  });
});
