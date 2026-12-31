import { expect, it } from "vitest";
// Not used here: they make a change to either stylesheet select this test, which reads the CSS files.
import "@usepico/conversation-ui/ui";
import "@usepico/edit-ui/ui";
import { addedHues, rows, signDistances } from "../test/edit-diff-contrast.ts";

it("reads the sign, line number and text of a changed row of an edit's diff at 4.5 to 1 or better on that row, in every theme and appearance", () => {
  const all = rows();
  expect(all).toHaveLength(60);
  expect(all.filter(({ ratio }) => ratio < 4.5)).toStrictEqual([]);
});

it("draws the + sign and the - sign of an edit's diff at least 0.1 apart in the a/b plane of OKLab, in every theme and appearance", () => {
  const all = signDistances();
  expect(all).toHaveLength(10);
  expect(all.filter(({ distance }) => distance < 0.1)).toStrictEqual([]);
});

it("draws the tint and the + sign of an added row from a green, between 115 and 165 degrees of OKLab hue, in every theme and appearance", () => {
  const all = addedHues();
  expect(all).toHaveLength(20);
  expect(all.filter(({ hue }) => hue < 115 || hue > 165)).toStrictEqual([]);
});
