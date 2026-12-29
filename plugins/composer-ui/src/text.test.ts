import { describe, expect, it } from "vitest";
import { docOf, offsetAt, offsetIn, posAt, takesDraft, textOf } from "@usepico/composer-ui/testing";

describe("the text of the message field", () => {
  it("keeps an end of the selection with the unchanged text before it, else after it, else at its offset", () => {
    expect(offsetIn("hello world", "hello brave world", 5)).toBe(5);
    expect(offsetIn("hello world", "hello brave world", 8)).toBe(14);
    expect(offsetIn("hello world", "hello brave world", 11)).toBe(17);
    expect(offsetIn("abcdef", "abXYZf", 3)).toBe(3);
    expect(offsetIn("abcdef", "ab", 4)).toBe(2);
  });

  it("maps a position of the document to an offset of the text and back, across lines", () => {
    const doc = docOf("ab\n\ncde");
    expect(textOf(doc)).toBe("ab\n\ncde");
    const offsets = [0, 1, 2, 3, 4, 5, 6, 7];
    expect(offsets.map((offset) => offsetAt(doc, posAt(doc, offset)))).toStrictEqual(offsets);
    expect(offsetAt(doc, 1)).toBe(0);
    expect(offsetAt(doc, doc.content.size - 1)).toBe(7);
  });

  it("takes the draft's text once the draft holds the editor's last change, and not before", () => {
    expect(takesDraft(2, 1, "ab", "a")).toBe(false);
    expect(takesDraft(2, 2, "ab", "")).toBe(true);
    expect(takesDraft(0, 0, "ab", "zz")).toBe(true);
    expect(takesDraft(2, 2, "ab", "ab")).toBe(false);
  });

  it("does not take a draft text that differs from the field's only in how it breaks lines", () => {
    expect(takesDraft(1, 1, "a\nb", "a\r\nb")).toBe(false);
    expect(takesDraft(1, 1, "a\nb", "a\rb")).toBe(false);
  });
});
