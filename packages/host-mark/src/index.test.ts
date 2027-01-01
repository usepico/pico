import { describe, expect, it } from "@effect/vitest";
import { patternOf, shapes } from "@usepico/host-mark";

// The rule of the icon, written out the slow way: a shape is 7 to 11 dots in a 4 by 4 grid, touches all four edges, and
// every dot reaches every other through neighbours above, below, left or right.
const dotsOf = (bits: number) => [...Array(16).keys()].filter((i) => (bits >> i) & 1);
const isShape = (bits: number) => {
  const on = new Set(dotsOf(bits));
  if (on.size < 7 || on.size > 11) return false;
  const rows = [...on].map((i) => i >> 2);
  const columns = [...on].map((i) => i & 3);
  if (!(rows.includes(0) && rows.includes(3) && columns.includes(0) && columns.includes(3)))
    return false;
  const [first] = on;
  if (first === undefined) return false;
  const seen = new Set<number>([first]);
  const queue = [first];
  for (let at = queue.pop(); at !== undefined; at = queue.pop()) {
    for (const [row, column] of [
      [-1, 0],
      [1, 0],
      [0, -1],
      [0, 1],
    ] as const) {
      const r = (at >> 2) + row;
      const c = (at & 3) + column;
      const next = r * 4 + c;
      if (r >= 0 && r < 4 && c >= 0 && c < 4 && on.has(next) && !seen.has(next)) {
        seen.add(next);
        queue.push(next);
      }
    }
  }
  return seen.size === on.size;
};
const rule = Array.from({ length: 1 << 16 }, (_, bits) => bits).filter(isShape);

const id = (...bytes: ReadonlyArray<number>) =>
  [...bytes, ...Array(32 - bytes.length).fill(0)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");

describe("a host's icon", () => {
  it("is one of the 6090 connected shapes, in order", () => {
    expect(rule).toHaveLength(6090);
    expect(shapes()).toEqual(rule);
  });

  it("takes the shape from the first 4 bytes of the id and the hue from the 5th, modulo 6090 and 12", () => {
    const cases = [
      { bytes: [0, 0, 0, 0, 0], shape: 0, hue: 8 },
      { bytes: [0, 0, 0, 1, 0], shape: 1, hue: 8 },
      // 6090 is 0x17ca: the shape wraps around, and the 5th byte is taken modulo 12.
      { bytes: [0, 0, 0x17, 0xca, 11], shape: 0, hue: 338 },
      { bytes: [0xff, 0xff, 0xff, 0xff, 0x0c], shape: 0xffffffff % 6090, hue: 8 },
      { bytes: [0, 0, 0, 5, 0xff], shape: 5, hue: (0xff % 12) * 30 + 8 },
      {
        bytes: [0x12, 0x34, 0x56, 0x78, 0x9a, 0xbc],
        shape: 0x12345678 % 6090,
        hue: (0x9a % 12) * 30 + 8,
      },
    ];
    for (const { bytes, shape, hue } of cases)
      expect(patternOf(id(...bytes))).toEqual({ bits: rule[shape], hue });
  });
});
