export interface Point {
  readonly x: number;
  readonly y: number;
}

export type Box = Pick<DOMRect, "left" | "top" | "right" | "bottom" | "width" | "height">;

export type Zone = "left" | "right" | "top" | "bottom" | "center";

const edge = 0.28;

export const zoneAt = (rect: Box, { x, y }: Point): Zone => {
  const edges: ReadonlyArray<readonly [Zone, number]> = [
    ["left", (x - rect.left) / rect.width],
    ["right", (rect.right - x) / rect.width],
    ["top", (y - rect.top) / rect.height],
    ["bottom", (rect.bottom - y) / rect.height],
  ];
  const [zone, fraction] = edges.reduce((near, each) => (each[1] < near[1] ? each : near));
  return fraction < edge ? zone : "center";
};

export const indexAt = (
  children: ReadonlyArray<Box>,
  { x, y }: Point,
  axis: "x" | "y",
  reversed: boolean,
) =>
  children.filter((rect) => {
    const middle = axis === "x" ? rect.left + rect.width / 2 : rect.top + rect.height / 2;
    const at = axis === "x" ? x : y;
    return reversed ? middle > at : middle < at;
  }).length;
