import { describe, expect, it } from "@effect/vitest";
import { conversationAt } from "./api.ts";
import { s1 } from "./testing/index.ts";
import { Seq } from "@usepico/transcript/api";
import { isAtEnd, readingIndex } from "./ui/scroll/reading.ts";
import { scrollToShow } from "./ui/scroll/arrival.ts";

const tops = (...all: ReadonlyArray<number>) => ({
  count: all.length,
  topOf: (index: number) => all[index] ?? 0,
});

describe("the row at the reading position", () => {
  const base = { held: null, atEnd: false, viewTop: 100, ...tops(-900, -300, 40, 124, 125, 700) };

  it("is the held row, also where the row cannot reach the top, over the end and the top of the view", () => {
    expect(readingIndex({ ...base, held: 1 })).toBe(1);
    expect(readingIndex({ ...base, held: 0, atEnd: true })).toBe(0);
    expect(readingIndex({ ...base, held: 5 })).toBe(5);
  });

  it("is the last row within the end, whatever the tops say", () => {
    expect(readingIndex({ ...base, atEnd: true })).toBe(5);
  });

  it("is the newest row whose top is at or above 24 px below the top of the view", () => {
    expect(readingIndex(base)).toBe(3);
    expect(readingIndex({ ...base, viewTop: 101 })).toBe(4);
    expect(readingIndex({ ...base, viewTop: 99 })).toBe(2);
  });

  it("is the first row when every row starts below that line, and null with no rows", () => {
    expect(readingIndex({ ...base, ...tops(500, 600), viewTop: 0 })).toBe(0);
    expect(readingIndex({ ...base, ...tops() })).toBeNull();
    expect(readingIndex({ ...base, ...tops(), atEnd: true })).toBeNull();
  });

  it("finds the row among thousands by reading few tops", () => {
    const read = new Set<number>();
    const all = Array.from({ length: 5_000 }, (_, index) => index * 10);
    const found = readingIndex({
      count: all.length,
      held: null,
      atEnd: false,
      viewTop: 1_000,
      topOf: (index) => {
        read.add(index);
        return all[index] ?? 0;
      },
    });
    expect(found).toBe(102);
    expect(read.size).toBeLessThan(20);
  });
});

describe("whether the view is at the end", () => {
  const scrolled = (top: number) => ({ scrollTop: top }) as HTMLElement;

  it("holds within 80 px of the end, which is scrollTop 0 in a column-reverse scroller", () => {
    expect(isAtEnd(scrolled(0))).toBe(true);
    expect(isAtEnd(scrolled(-80))).toBe(true);
    expect(isAtEnd(scrolled(-81))).toBe(false);
  });
});

describe("where a jump puts a row", () => {
  const view = { top: 100, height: 400 };

  it("with align start, stands 8 px below the top of the view, also for a row taller than the view", () => {
    expect(scrollToShow({ top: 700, height: 40 }, view, "start")).toBe(592);
    expect(scrollToShow({ top: 700, height: 900 }, view, "start")).toBe(592);
  });

  it("without align, still stands in the middle, or at the top when taller than the view", () => {
    expect(scrollToShow({ top: 700, height: 40 }, view)).toBe(420);
    expect(scrollToShow({ top: 700, height: 400 }, view)).toBe(600);
  });
});

describe("conversationAt", () => {
  it("names the seq alone by default, and adds align only when asked", () => {
    expect(conversationAt({ session: s1, seq: Seq.make(7) }).at).toStrictEqual({ seq: 7 });
    expect(conversationAt({ session: s1, seq: Seq.make(7), align: "start" }).at).toStrictEqual({
      seq: 7,
      align: "start",
    });
  });
});
