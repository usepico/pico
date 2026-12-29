import { describe, expect, it } from "@effect/vitest";
import { matchItems } from "@usepico/palette-ui/api";

const item = (label: string, detail?: string) => ({
  label,
  ...(detail === undefined ? {} : { detail }),
});
const labelsFor = (query: string, items: ReadonlyArray<ReturnType<typeof item>>) =>
  matchItems(query, items).map(({ label }) => label);

describe("matchItems", () => {
  it("keeps every item, unmarked and in order, for an empty query", () => {
    expect(matchItems("  ", [item("b"), item("a")])).toStrictEqual([
      { label: "b", marks: [] },
      { label: "a", marks: [] },
    ]);
  });

  it("keeps the items that have every word of the query in the label or the detail, ignoring case and accents", () => {
    const items = [
      item("Fix flaky layout test", "harbor"),
      item("Résumé draft", "website"),
      item("Launch post", "harbor"),
    ];
    expect(labelsFor("LAYOUT test", items)).toStrictEqual(["Fix flaky layout test"]);
    expect(labelsFor("resume", items)).toStrictEqual(["Résumé draft"]);
    expect(labelsFor("harbor", items)).toStrictEqual(["Fix flaky layout test", "Launch post"]);
    expect(labelsFor("launch harbor", items)).toStrictEqual(["Launch post"]);
    expect(labelsFor("launch website", items)).toStrictEqual([]);
  });

  it("ranks label matches at word starts first, then other label matches, then detail matches, each in the order it came", () => {
    const items = [
      item("Draft", "compact"),
      item("Recompile"),
      item("Compose a post"),
      item("Compare layouts"),
      item("The composer", "x"),
    ];
    expect(labelsFor("comp", items)).toStrictEqual([
      "Compose a post",
      "Compare layouts",
      "The composer",
      "Recompile",
      "Draft",
    ]);
  });

  it("marks the ranges of the label that the words match, merged, at the original characters", () => {
    expect(matchItems("comp lay", [item("Compare layouts")])[0]?.marks).toStrictEqual([
      [0, 4],
      [8, 11],
    ]);
    expect(matchItems("ab abc", [item("abcd")])[0]?.marks).toStrictEqual([[0, 3]]);
    expect(matchItems("cafe", [item("Un café noir")])[0]?.marks).toStrictEqual([[3, 7]]);
    expect(matchItems("harbor", [item("Fix", "harbor")])[0]?.marks).toStrictEqual([]);
  });

  it("marks a word at its first start of a word in the label, and else its first occurrence", () => {
    expect(matchItems("st", [item("test start")])[0]?.marks).toStrictEqual([[5, 7]]);
    expect(matchItems("est", [item("test start")])[0]?.marks).toStrictEqual([[1, 4]]);
  });

  it("marks whole characters of the label, whatever its code points and accents", () => {
    const labels = ["😀ab", "cafe\u0301 au lait", "Straße 1", "İstanbul", "日本語テスト", "a😀😀b"];
    const fold = (text: string) => text.normalize("NFD").replaceAll(/\p{M}/gu, "").toLowerCase();
    for (const label of labels) {
      const chars = Array.from(label);
      for (let start = 0; start < chars.length; start++)
        for (let end = start + 1; end <= chars.length; end++) {
          const query = fold(chars.slice(start, end).join("")).trim();
          if (query === "" || /\s/u.test(query)) continue;
          const [found] = matchItems(query, [{ label }]);
          expect(found, `${query} in ${label}`).toBeDefined();
          expect(found?.marks.length, `${query} in ${label}`).toBeGreaterThan(0);
          for (const [from, to] of found?.marks ?? []) {
            expect(from, `${query} in ${label}`).toBeLessThan(to);
            expect(fold(label.slice(from, to)), `${query} in ${label}`).toContain(query);
          }
        }
    }
    expect(matchItems("b", [{ label: "😀ab" }])[0]?.marks).toStrictEqual([[3, 4]]);
    expect(matchItems("e", [{ label: "cafe\u0301" }])[0]?.marks).toStrictEqual([[3, 5]]);
  });

  it("takes a character outside the basic plane as one character when it looks for the start of a word", () => {
    const labels = matchItems("b", [
      { label: "ab" },
      { label: "\u{10400}b" },
      { label: "a b" },
    ]).map(({ label }) => label);
    expect(labels).toStrictEqual(["a b", "ab", "\u{10400}b"]);
  });
});
