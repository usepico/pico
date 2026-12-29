import { describe, expect, it } from "@effect/vitest";
import type { UiPlugin } from "@usepico/ui/client";

type PanelTree = UiPlugin.PanelTree;
import { type Box, laidOut, panelBoxes } from "@usepico/ui-desktop/boxes";

const area = (width: number, height: number): Box => ({ x: 0, y: 0, width, height });

const sizes = (tree: PanelTree, width: number, height: number, gap = 8) =>
  Object.fromEntries(
    panelBoxes(laidOut(tree, area(width, height), gap)).map(([name, box]) => [
      name,
      [Math.round(box.x), Math.round(box.y), Math.round(box.width), Math.round(box.height)],
    ]),
  );

const sideColumn: PanelTree = {
  row: [{ panel: "main" }, { panel: "side", share: 0.3, min: 320, max: 480 }],
};

describe("the boxes of a preset's Panels", () => {
  it("gives a lone Panel the whole area", () => {
    expect(sizes({ panel: "main" }, 800, 600)).toStrictEqual({ main: [0, 0, 800, 600] });
  });

  it("gives a Panel with a share that part of the width without the gaps, and the others the rest", () => {
    expect(sizes({ row: [{ panel: "a" }, { panel: "b", share: 0.25 }] }, 1008, 600)).toStrictEqual({
      a: [0, 0, 750, 600],
      b: [758, 0, 250, 600],
    });
  });

  it("splits what the shares leave evenly among the Panels with none", () => {
    expect(
      sizes({ row: [{ panel: "a" }, { panel: "b", share: 0.5 }, { panel: "c" }] }, 1016, 100),
    ).toStrictEqual({ a: [0, 0, 250, 100], b: [258, 0, 500, 100], c: [766, 0, 250, 100] });
  });

  it("keeps the side Panel at its min in a narrow window, at its share in a middle one and at its max in a wide one", () => {
    const side = (width: number) => sizes(sideColumn, width, 600)["side"]?.[2];
    expect(side(760)).toBe(320);
    expect(side(1608)).toBe(480);
    expect(side(1208)).toBe(360);
    expect(side(2408)).toBe(480);
  });

  it("gives what a limit holds back to the Panels that still have room", () => {
    expect(sizes(sideColumn, 2408, 600)).toStrictEqual({
      main: [0, 0, 1920, 600],
      side: [1928, 0, 480, 600],
    });
  });

  it("splits a column by height and nests a row inside a column", () => {
    const tree: PanelTree = {
      row: [
        { panel: "main" },
        {
          share: 0.4,
          column: [{ panel: "top", share: 0.25 }, { row: [{ panel: "l" }, { panel: "r" }] }],
        },
      ],
    };
    expect(sizes(tree, 1008, 508)).toStrictEqual({
      main: [0, 0, 600, 508],
      top: [608, 0, 400, 125],
      l: [608, 133, 196, 375],
      r: [812, 133, 196, 375],
    });
  });

  it("applies a limit along the axis of the column that holds the Panel", () => {
    const tree: PanelTree = { column: [{ panel: "a" }, { panel: "b", max: 100 }] };
    expect(sizes(tree, 400, 508)["b"]).toStrictEqual([0, 408, 400, 100]);
  });
});
