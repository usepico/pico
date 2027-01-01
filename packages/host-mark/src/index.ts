import type * as Html from "effect/ui/html/Html";

const HUES = 12;
const SIZE = 16;
const COLUMN_LEFT = 0x1111;
const COLUMN_RIGHT = 0x8888;
const EDGES = [0x000f, 0xf000, COLUMN_LEFT, COLUMN_RIGHT];

const count = (bits: number) => {
  let n = 0;
  for (let rest = bits; rest !== 0; rest &= rest - 1) n += 1;
  return n;
};

// Grows from the lowest dot through neighbours that are on, a whole row at a time.
const connected = (bits: number) => {
  let seen = bits & -bits;
  for (;;) {
    const next =
      (seen |
        ((seen << 1) & ~COLUMN_LEFT) |
        ((seen >> 1) & ~COLUMN_RIGHT) |
        (seen << 4) |
        (seen >> 4)) &
      bits;
    if (next === seen) return seen === bits;
    seen = next;
  }
};

// One connected shape of 7 to 11 dots that touches all four edges. Scattered dots read as noise at 15 px.
export const isShape = (bits: number) => {
  const dots = count(bits);
  return dots >= 7 && dots <= 11 && EDGES.every((edge) => (bits & edge) !== 0) && connected(bits);
};

let table: ReadonlyArray<number> | undefined;
// Built when the first icon is drawn, so that importing the package costs nothing.
export const shapes = (): ReadonlyArray<number> => {
  if (table === undefined) {
    const found: Array<number> = [];
    for (let bits = 0; bits < 1 << SIZE; bits++) if (isShape(bits)) found.push(bits);
    table = found;
  }
  return table;
};

export interface Pattern {
  // Bit i is the dot in row i >> 2 and column i & 3.
  readonly bits: number;
  readonly hue: number;
}

export const patternOf = (hostId: string): Pattern => {
  const all = shapes();
  const bits = all[Number.parseInt(hostId.slice(0, 8), 16) % all.length];
  if (bits === undefined) throw new Error("the table of shapes is empty");
  return {
    bits,
    hue: (Number.parseInt(hostId.slice(8, 10), 16) % HUES) * (360 / HUES) + 8,
  };
};

const LIGHT = { lightness: 0.55, chroma: 0.15 };
const DARK = { lightness: 0.79, chroma: 0.13 };

const colour = (hue: number) =>
  `light-dark(oklch(${LIGHT.lightness} ${LIGHT.chroma} ${hue}), oklch(${DARK.lightness} ${DARK.chroma} ${hue}))`;

// What both renderers draw: the attributes of the svg, and of each of its 16 circles.
const drawing = (hostId: string, size: string) => {
  const { bits, hue } = patternOf(hostId);
  return {
    svg: {
      viewBox: "0 0 16 16",
      "aria-hidden": "true" as const,
      style: `flex:none;display:block;width:${size};height:${size};color:${colour(hue)}`,
    },
    circles: Array.from({ length: SIZE }, (_, i) => {
      const on = ((bits >> i) & 1) === 1;
      return {
        cx: String(2 + (i % 4) * 4),
        cy: String(2 + (i >> 2) * 4),
        r: on ? "1.72" : "0.6",
        fill: "currentColor",
        opacity: on ? "1" : "0.55",
      };
    }),
  };
};

// The icon in a view made with effect/ui. size is a CSS length.
export const markView = <Msg>(h: Html.H<Msg>, hostId: string, size = "22px") => {
  const { svg, circles } = drawing(hostId, size);
  return h.svg
    .class("host-mark")
    .attrs(svg)
    .children(...circles.map((circle) => h.circle.attrs(circle)));
};

// What markElement needs of a document and of the elements it makes, so that this package needs no DOM types.
interface SvgNode<E> {
  setAttribute(name: string, value: string): void;
  append(...children: Array<E>): void;
}

// The same icon as a DOM element, for pages that are not made with effect/ui. Pass the page's document.
export const markElement = <E extends SvgNode<E>>(
  document: { createElementNS(namespace: string, name: string): E },
  hostId: string,
  size = "22px",
) => {
  const make = (name: string, attributes: Record<string, string>) => {
    const made = document.createElementNS("http://www.w3.org/2000/svg", name);
    for (const [key, value] of Object.entries(attributes)) made.setAttribute(key, value);
    return made;
  };
  const { svg, circles } = drawing(hostId, size);
  const made = make("svg", { class: "host-mark", ...svg });
  made.append(...circles.map((circle) => make("circle", circle)));
  return made;
};
