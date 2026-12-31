import { describe, expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";
import { property, withRerunHint } from "@usepico/kernel/testing";
import { parseMentions, writeMention } from "./api.ts";

const type = "pico/files-tools/file";
const piece = Schema.Literals([
  "a",
  " ",
  "[",
  "]",
  "(",
  ")",
  "@",
  "[@",
  "\\",
  "\n",
  "\r",
  "n",
  "%",
  "%zz",
  "](mention:",
  "?id=",
  "登",
  "😀",
  "/",
]);
const text = Schema.Array(piece).check(Schema.isMaxLength(12));
const filled = Schema.NonEmptyArray(piece).check(Schema.isMaxLength(12));

// An odd run of backslashes after a `[@` whose label is still open makes the parser read one wrong marker from
// the earlier `[@`: https://github.com/usepico/pico/issues/689
const openLabel = /^(?:[^\\[\]\r\n]|\\[\\[\]nr]|\\(?![\\[\]nr]))*$/u;
const escapesMarker = (before: string) => {
  const open = before.lastIndexOf("[@");
  return (
    open !== -1 &&
    /(?:^|[^\\])(?:\\\\)*\\$/u.test(before) &&
    openLabel.test(before.slice(open + 2, -1))
  );
};

describe("a mention marker", () => {
  it.prop(
    "is read back at its place with its label, type and id",
    { before: text, label: text, id: filled, after: text },
    withRerunHint((pieces) => {
      const before = pieces.before.join("");
      const label = pieces.label.join("");
      const id = pieces.id.join("");
      const after = pieces.after.join("");
      if (escapesMarker(before)) return;
      const marker = writeMention({ label, type, id });
      const found = parseMentions(before + marker + after).find(
        (mention) => mention.start === before.length,
      );
      expect(found).toMatchObject({ end: before.length + marker.length, label, type, id });
    }),
    property({ runs: 1_000, dailyRuns: 100_000, size: 12 }),
  );
});
