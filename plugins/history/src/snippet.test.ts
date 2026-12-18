import { describe, expect, it } from "vitest";
import { snippetLength, snippetOf } from "./snippet.ts";
import { spansOf, termsOf } from "./words.ts";

const snippet = (text: string, query: string) => snippetOf(text, spansOf(text, termsOf(query)));

const marked = ({ snippet: text, matches }: ReturnType<typeof snippet>) =>
  matches.map(([start, end]) => text.slice(start, end));

describe("snippetOf", () => {
  it("answers a short text whole, with each run of whitespace as one space and the spans of the words found", () => {
    const found = snippet("  where does\n\n the   osprey\tnest?  ", "osprey nest");
    expect(found).toEqual({
      snippet: "where does the osprey nest?",
      matches: [
        [15, 21],
        [22, 26],
      ],
    });
  });

  it("cuts a long text to a window around the match, marks each cut end with …, and opens and closes on whole words", () => {
    const before = Array.from({ length: 60 }, (_, i) => `w${i}`).join(" ");
    const after = Array.from({ length: 60 }, (_, i) => `v${i}`).join(" ");
    const found = snippet(`${before} the osprey dives ${after}`, "osprey");
    expect(found.snippet.startsWith("…w")).toBe(true);
    expect(found.snippet.endsWith("…")).toBe(true);
    expect(found.snippet.length).toBeLessThanOrEqual(snippetLength + 2);
    expect(marked(found)).toEqual(["osprey"]);
    const words = found.snippet.slice(1, -1).split(" ");
    for (const word of words)
      expect(`${before} the osprey dives ${after}`.split(" ")).toContain(word);
  });

  it("picks the window that holds the most different words of the query", () => {
    const filler = "lorem ipsum dolor sit amet ".repeat(12);
    const text = `osprey alone here. ${filler} an osprey and its nest together. ${filler}`;
    expect(marked(snippet(text, "osprey nest"))).toEqual(["osprey", "nest"]);
  });

  it("marks CJK words where they appear, and Latin words as whole tokens they start", () => {
    expect(marked(snippet("Compactions 压缩上下文 compaction", "compaction 上下"))).toEqual([
      "Compactions",
      "上下",
      "compaction",
    ]);
  });

  it("marks a word whatever its case and accents, as FTS5 matches it", () => {
    expect(marked(snippet("A NAÏVE café", "naive Cafe"))).toEqual(["NAÏVE", "café"]);
  });

  it("never splits a character outside the BMP at a cut end", () => {
    const text = `${"😀".repeat(100)} osprey ${"😀".repeat(100)}`;
    const found = snippet(text, "osprey");
    expect(found.snippet.isWellFormed()).toBe(true);
    expect(marked(found)).toEqual(["osprey"]);
  });
});
