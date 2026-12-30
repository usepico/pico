import { describe, expect, it } from "vitest";
import { SessionId } from "@usepico/transcript/api";
import { closedRows, markCounts, pillOf, rowsOf, type Seen } from "./fold.ts";
import type { Listed } from "./groups.ts";

const id = (n: number) => SessionId.make(`01KDVDNA006WS0A7AS7VS1T4T${"0123456789ABCDEFGH"[n]}`);
const session = (n: number, extra: Partial<Listed> = {}): Listed => ({
  id: id(n),
  title: `Title ${n}`,
  created: 1,
  lastMessage: 1,
  mark: null,
  workspace: null,
  draft: false,
  ...extra,
});
const many = (count: number, marks: Record<number, Partial<Listed>> = {}) =>
  Array.from({ length: count }, (_, n) => session(n, marks[n]));
const ids = (rows: ReadonlyArray<Listed>) => rows.map((row) => row.id);
const nobody: Seen = { current: null, focus: null };
const closed = { expanded: false, drawn: null, retained: false, seen: nobody };

describe("the rows a group draws", () => {
  it("draws the first five in the order given and counts the rest", () => {
    const { rows, hidden, button } = rowsOf("g", many(12), closed);
    expect(ids(rows)).toStrictEqual([0, 1, 2, 3, 4].map(id));
    expect([hidden, button]).toStrictEqual([7, "Show 7 more"]);
  });

  it("draws every session with a mark, every draft and the current session in its place", () => {
    const sessions = many(12, {
      6: { mark: "running" },
      7: { draft: true },
      9: { mark: "unread" },
    });
    const { rows, hidden } = rowsOf("g", sessions, {
      ...closed,
      seen: { current: id(10), focus: null },
    });
    expect(ids(rows)).toStrictEqual([0, 1, 2, 3, 4, 6, 7, 9, 10].map(id));
    expect(hidden).toBe(3);
  });

  it("draws the focused session", () => {
    const { rows } = rowsOf("g", many(8), {
      ...closed,
      seen: { current: null, focus: { session: id(7), more: null } },
    });
    expect(ids(rows).at(-1)).toBe(id(7));
  });

  it("has no button when nothing is hidden, and Show less when every row is drawn", () => {
    expect(rowsOf("g", many(5), closed).button).toBeNull();
    const open = rowsOf("g", many(12), { ...closed, expanded: true });
    expect([open.rows.length, open.hidden, open.button]).toStrictEqual([12, 0, "Show less"]);
    expect(rowsOf("g", many(5), { ...closed, expanded: true }).button).toBeNull();
  });

  it("draws only what a held group drew, and the current and focused sessions", () => {
    const drawn = new Set([id(0), id(1), id(8)]);
    const held = { ...closed, drawn };
    expect(ids(rowsOf("g", many(12), held).rows)).toStrictEqual([0, 1, 8].map(id));
    const seen = { current: id(3), focus: { session: id(5), more: null } };
    expect(ids(rowsOf("g", many(12), { ...held, seen }).rows)).toStrictEqual(
      [0, 1, 3, 5, 8].map(id),
    );
  });

  it("keeps the button when the rows it hid are gone, while the group is held or the button has the focus", () => {
    const retained = rowsOf("g", many(3), { ...closed, retained: true });
    expect([retained.hidden, retained.button]).toStrictEqual([0, "Show more"]);
    const focused = rowsOf("g", many(3), {
      ...closed,
      seen: { current: null, focus: { session: null, more: "g" } },
    });
    expect(focused.button).toBe("Show more");
    const other = rowsOf("g", many(3), {
      ...closed,
      seen: { current: null, focus: { session: null, more: "h" } },
    });
    expect(other.button).toBeNull();
    expect(rowsOf("g", many(3), { ...closed, expanded: true, retained: true }).button).toBe(
      "Show less",
    );
  });

  it("gives the rows a closed group would draw", () => {
    expect(ids(closedRows(many(7, { 6: { mark: "failed" } }), nobody))).toStrictEqual(
      [0, 1, 2, 3, 4, 6].map(id),
    );
  });
});

describe("the marks counted in a collapsed heading", () => {
  it("lists needs you, failed, unread and running, each with its count, and leaves out the rest", () => {
    const sessions = many(8, {
      0: { mark: "unread" },
      1: { mark: "running" },
      2: { mark: "unread" },
      3: { mark: "needs you" },
      4: { mark: "failed" },
    });
    expect(markCounts(sessions)).toStrictEqual([
      { mark: "needs you", count: 1 },
      { mark: "failed", count: 1 },
      { mark: "unread", count: 2 },
      { mark: "running", count: 1 },
    ]);
    expect(markCounts(many(3))).toStrictEqual([]);
  });
});

describe("the pill", () => {
  const root = { top: 100, bottom: 500 };
  const at = (row: string, top: number, visible = false) => ({
    row,
    box: { top, bottom: top + 32 },
    visible,
  });

  it("says nothing while every asking row is in view", () => {
    expect(pillOf(root, [at("a", 200, true)])).toBeNull();
    expect(pillOf(root, [])).toBeNull();
  });

  it("counts the rows out of view and points to the nearest, below or above", () => {
    expect(pillOf(root, [at("far", 900), at("near", 520), at("seen", 200, true)])).toStrictEqual({
      count: 2,
      up: false,
      row: "near",
    });
    expect(pillOf(root, [at("far", -900), at("near", 40)])).toStrictEqual({
      count: 2,
      up: true,
      row: "near",
    });
  });

  it("picks by the distance to the visible part when rows lie on both sides", () => {
    expect(pillOf(root, [at("above", 20), at("below", 900)])?.up).toBe(true);
    expect(pillOf(root, [at("above", -900), at("below", 510)])?.up).toBe(false);
  });
});
