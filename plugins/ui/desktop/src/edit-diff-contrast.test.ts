import { expect, it } from "vitest";
// Not used here: they make a change to either stylesheet select this test, which reads the CSS files.
import "@usepico/conversation-ui/ui";
import "@usepico/edit-ui/ui";
import type { ThemeName } from "@usepico/theme-ui/api";
import { addedHues, rows, signDistances } from "../test/edit-diff-contrast.ts";

it("reads the sign, line number and text of a changed row of an edit's diff at 4.5 to 1 or better on that row, in every theme and appearance", () => {
  const all = rows();
  expect(all).toHaveLength(168);
  expect(all.filter(({ ratio }) => ratio < 4.5)).toStrictEqual([]);
});

it("draws the + sign and the - sign of an edit's diff at least 0.1 apart in the a/b plane of OKLab, in every theme and appearance", () => {
  const all = signDistances();
  expect(all).toHaveLength(28);
  expect(all.filter(({ distance }) => distance < 0.1)).toStrictEqual([]);
});

// Degrees of OKLab hue, in -180 to 180. Gruvbox's official green is an olive, and Rosé Pine's palette has no green, so its
// added row is the teal of its success color.
const greens: Partial<Record<ThemeName, readonly [number, number]>> = {
  Gruvbox: [100, 125],
  "Rosé Pine": [-165, -135],
};

it("draws the tint and the + sign of an added row from a green, between 115 and 165 degrees of OKLab hue, in every theme and appearance but Gruvbox's olive and Rosé Pine's teal, which keep their own range", () => {
  const all = addedHues();
  expect(all).toHaveLength(56);
  expect(
    all.filter(({ theme, hue }) => {
      const [low, high] = greens[theme] ?? [115, 165];
      return hue < low || hue > high;
    }),
  ).toStrictEqual([]);
});
