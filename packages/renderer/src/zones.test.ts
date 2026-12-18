import { expect, it } from "vitest";
import { type Box, indexAt, zoneAt } from "@usepico/renderer/testing";

const boxAt = (left: number, top: number, width: number, height: number): Box => ({
  left,
  top,
  width,
  height,
  right: left + width,
  bottom: top + height,
});

// A 300 x 200 pane at (300, 100); the point is at the fractions fx, fy of its width and height.
const pane = boxAt(300, 100, 300, 200);
const zone = (fx: number, fy: number) => zoneAt(pane, { x: 300 + fx * 300, y: 100 + fy * 200 });

it("puts a point within 28% of an edge in that edge's zone, and any other in the center", () => {
  expect([zone(0.1, 0.5), zone(0.5, 0.5), zone(0.9, 0.5)]).toEqual(["left", "center", "right"]);
  expect([zone(0.5, 0.1), zone(0.5, 0.9)]).toEqual(["top", "bottom"]);
  expect([zone(0.5, 0.27), zone(0.5, 0.29), zone(0.5, 0.71), zone(0.5, 0.73)]).toEqual([
    "top",
    "center",
    "center",
    "bottom",
  ]);
  expect([zone(0.27, 0.5), zone(0.29, 0.5), zone(0.71, 0.5), zone(0.73, 0.5)]).toEqual([
    "left",
    "center",
    "center",
    "right",
  ]);
});

it("puts a point near two edges in the zone of the nearer one", () => {
  expect([zone(0.1, 0.05), zone(0.05, 0.1), zone(0.95, 0.8)]).toEqual(["top", "left", "right"]);
});

// Three 100 px children from 0, with their middles at 50, 150 and 250.
const row = [boxAt(0, 0, 100, 30), boxAt(100, 0, 100, 30), boxAt(200, 0, 100, 30)];
const column = [boxAt(0, 0, 100, 30), boxAt(0, 30, 100, 30), boxAt(0, 60, 100, 30)];

it("counts the children whose middle along the axis is before the point", () => {
  expect([10, 50, 60, 160, 260].map((x) => indexAt(row, { x, y: 15 }, "x", false))).toEqual([
    0, 0, 1, 2, 3,
  ]);
  expect([5, 20, 50, 80].map((y) => indexAt(column, { x: 500, y }, "y", false))).toEqual([
    0, 1, 2, 3,
  ]);
  expect(indexAt([], { x: 500, y: 500 }, "x", false)).toBe(0);
});

it("counts the children whose middle is after the point in a list drawn from its end", () => {
  const reversedRow = [...row].reverse();
  const reversedColumn = [...column].reverse();
  expect(
    [290, 260, 240, 140, 40].map((x) => indexAt(reversedRow, { x, y: 15 }, "x", true)),
  ).toEqual([0, 0, 1, 2, 3]);
  expect([85, 70, 40, 10].map((y) => indexAt(reversedColumn, { x: 500, y }, "y", true))).toEqual([
    0, 1, 2, 3,
  ]);
});

it("never counts a child whose middle is exactly at the point, in either order", () => {
  const reversedRow = [...row].reverse();
  const reversedColumn = [...column].reverse();
  expect([50, 150, 250].map((x) => indexAt(row, { x, y: 15 }, "x", false))).toEqual([0, 1, 2]);
  expect([250, 150, 50].map((x) => indexAt(reversedRow, { x, y: 15 }, "x", true))).toEqual([
    0, 1, 2,
  ]);
  expect([15, 45, 75].map((y) => indexAt(column, { x: 500, y }, "y", false))).toEqual([0, 1, 2]);
  expect([75, 45, 15].map((y) => indexAt(reversedColumn, { x: 500, y }, "y", true))).toEqual([
    0, 1, 2,
  ]);
});
