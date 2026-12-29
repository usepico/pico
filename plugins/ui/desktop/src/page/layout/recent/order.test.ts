import { describe, expect, it } from "@effect/vitest";
import { ranked, seeded, type SpaceTabs, touched, usedTab } from "@usepico/ui-desktop/recent-order";

const spaces: ReadonlyArray<SpaceTabs> = [
  {
    id: "s1",
    panels: [
      { shown: "a", tabs: ["a", "b"] },
      { shown: "c", tabs: ["c"] },
    ],
  },
  { id: "s2", panels: [{ shown: "d", tabs: ["d", "e"] }] },
  { id: "s3", panels: [{ shown: undefined, tabs: [] }] },
];

describe("the order of recently used tabs", () => {
  it("is seeded with the shown tab of each Panel, the current Space first and each Panel by recency", () => {
    expect(seeded(spaces, "s2")).toStrictEqual(["d", "a", "c"]);
    expect(seeded(spaces, "s1")).toStrictEqual(["a", "c", "d"]);
    expect(seeded(spaces, "s3")).toStrictEqual(["a", "c", "d"]);
  });

  it("has the tab in use first, then the tabs by use, then the tabs never used in window order", () => {
    expect(ranked(["c", "b"], spaces, "s1")).toStrictEqual(["a", "c", "b", "d", "e"]);
    expect(ranked(["e", "gone", "a"], spaces, "s3")).toStrictEqual(["e", "a", "b", "c", "d"]);
  });

  it("has no tab in use in an empty Space", () => {
    expect(usedTab(spaces, "s3")).toBeUndefined();
    expect(usedTab(spaces, "s2")).toBe("d");
  });

  it("moves a tab to the front once", () => {
    expect(touched(["a", "b", "c"], "c")).toStrictEqual(["c", "a", "b"]);
    expect(touched(["a"], "z")).toStrictEqual(["z", "a"]);
  });
});
