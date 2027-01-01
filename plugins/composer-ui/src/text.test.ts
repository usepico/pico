import { describe, expect, it } from "vitest";
import {
  docOf,
  lineOf,
  offsetAt,
  offsetIn,
  posAt,
  sliceOf,
  snappedToWord,
  takesDraft,
  textOf,
  textOfSlice,
} from "@usepico/composer-ui/testing";
import { parseMentions, writeMention } from "@usepico/mentions/api";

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

  it("puts a position in the first fifth of a word of letters at its start and the rest at its end, and leaves other positions", () => {
    expect(snappedToWord("mountain", 1)).toBe(0);
    expect(snappedToWord("mountain", 2)).toBe(8);
    expect(snappedToWord("mountain", 7)).toBe(8);
    expect(snappedToWord("hello world", 5)).toBe(5);
    expect(snappedToWord("hello world", 6)).toBe(6);
    expect(snappedToWord("hello world", 8)).toBe(11);
    expect(snappedToWord("\u4f60hao", 1)).toBe(1);
    expect(snappedToWord("\u4f60\u597d\u4e16\u754c", 1)).toBe(1);
    expect(snappedToWord("", 0)).toBe(0);
  });

  const mention = (label: string, id = label) =>
    writeMention({ label, type: "acme/words/word", id });
  const chipsOf = (text: string) => {
    const found: Array<string> = [];
    docOf(text).descendants((node) => {
      if (node.type.name === "mention") found.push(String(node.attrs.label));
    });
    return found;
  };

  it("holds each mention of the text as one chip and gives the text back as written, for labels with brackets, a percent sign, a backslash, quotes, a long name and right-to-left text", () => {
    const labels = [
      "a]b[c",
      "[id].tsx",
      "100%.md",
      "back\\slash",
      'say "hi"',
      "it's",
      "x".repeat(300),
      "\u05e9\u05dc\u05d5\u05dd",
      "\u4f60\u597d \u{1F600}",
    ];
    for (const label of labels) {
      const text = `before ${mention(label)} after\n${mention(label)}${mention("two")}`;
      expect(chipsOf(text)).toStrictEqual([label, label, "two"]);
      expect(textOf(docOf(text))).toBe(text);
    }
  });

  it("counts a chip as the characters of its marker in an offset, and puts a position between two chips and at both ends of a line", () => {
    const [one, two] = [mention("harbor"), mention("kelp")];
    const text = `${one}${two}\nx${one}`;
    const doc = docOf(text);
    const boundaries = [
      0,
      one.length,
      one.length + two.length,
      one.length + two.length + 1,
      one.length + two.length + 2,
      text.length,
    ];
    expect(boundaries.map((offset) => offsetAt(doc, posAt(doc, offset)))).toStrictEqual(boundaries);
    expect([1, 2, 3].map((pos) => offsetAt(doc, pos))).toStrictEqual([
      0,
      one.length,
      one.length + two.length,
    ]);
  });

  it("puts an offset inside a marker on the nearer side of the chip", () => {
    const one = mention("harbor");
    const doc = docOf(`a${one}b`);
    expect(offsetAt(doc, posAt(doc, 2))).toBe(1);
    expect(offsetAt(doc, posAt(doc, one.length))).toBe(one.length + 1);
  });

  it("keeps the caret outside every marker when the draft changes under it, for markers that share a prefix or a suffix", () => {
    const pieces = [
      "a",
      " ",
      mention("a", "1"),
      mention("a", "12"),
      mention("ab", "1"),
      mention("a", "2"),
    ];
    const texts = pieces.flatMap((x) => pieces.flatMap((y) => pieces.map((z) => `${x}${y}${z}`)));
    let checked = 0;
    for (const current of texts)
      for (const next of texts) {
        const bounds = [
          0,
          current.length,
          ...parseMentions(current).flatMap(({ start, end }) => [start, end]),
        ];
        for (const offset of bounds) {
          const at = offsetIn(current, next, offset);
          expect(parseMentions(next).some(({ start, end }) => start < at && at < end)).toBe(false);
          checked++;
        }
      }
    expect(checked).toBeGreaterThan(10_000);
  });

  it("gives the marker of a chip in a copied selection, so that pasting it gives the chip back", () => {
    const text = `see ${mention("harbor")} and ${mention("kelp")}`;
    expect(textOfSlice(sliceOf(text))).toBe(text);
    expect(chipsOf(textOfSlice(sliceOf(text)))).toStrictEqual(["harbor", "kelp"]);
  });

  it("puts a position of a line with a chip in a word by the line's characters", () => {
    expect(snappedToWord("\uFFFC mountain", 5)).toBe(10);
    expect(snappedToWord("\uFFFC\uFFFC mountain", 6)).toBe(11);
  });

  it("counts a chip as one character in the text of its line, so that an offset of it is a position of the line", () => {
    const doc = docOf(`ab${mention("harbor")}cd`);
    expect(lineOf(doc.firstChild as never)).toBe("ab\uFFFCcd");
  });

  it("shows a marker as it was written, also when writeMention would write it another way", () => {
    for (const text of [
      "a [@x](mention:acme/words/word?id=%2f) b",
      "[@x](mention:acme/words/word?id=a%41b)",
    ])
      expect(textOf(docOf(text))).toBe(text);
  });
});
