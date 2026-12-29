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
});
