import { describe, expect, it } from "vitest";
import { boundedLine } from "@usepico/loop/api";

describe("boundedLine", () => {
  it.each([
    ["trims and joins lines with one space", "  a\r\n  b \n\n c\u2028d  ", 50, "a b c d"],
    ["breaks at next line, vertical tab and form feed", "a\u0085b\vc\fd", 50, "a b c d"],
    ["keeps a line within the limit", "x".repeat(20), 20, "x".repeat(20)],
    ["cuts at the limit", "x".repeat(21), 20, "x".repeat(20)],
    ["leaves no half a surrogate", `${"x".repeat(19)}😀`, 20, "x".repeat(19)],
    ["keeps a whole emoji that fits", `${"x".repeat(18)}😀😀`, 20, `${"x".repeat(18)}😀`],
    ["cuts between graphemes", `${"x".repeat(17)}👨‍👩‍👧`, 20, "x".repeat(17)],
    ["drops the space the cut leaves at the end", `${"x".repeat(19)} y`, 20, "x".repeat(19)],
    ["leaves no half a surrogate of a first character that is cut", "😀😀", 1, ""],
    ["answers blank for blank", " \n ", 20, ""],
  ])("%s", (_name, text, limit, wanted) => {
    expect(boundedLine(text, limit)).toBe(wanted);
  });
});
