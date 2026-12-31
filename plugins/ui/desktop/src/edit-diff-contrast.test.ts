import { expect, it } from "vitest";
import "@usepico/conversation-ui/ui";
import "@usepico/edit-ui/ui";
import { rows } from "../test/edit-diff-contrast.ts";

it("reads the sign, line number and text of a changed row of an edit's diff at 4.5 to 1 or better on that row, in every theme and appearance", () => {
  const all = rows();
  expect(all).toHaveLength(60);
  expect(all.filter(({ ratio }) => ratio < 4.5)).toStrictEqual([]);
});
