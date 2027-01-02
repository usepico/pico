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
// Built on the first call, so that importing the package costs nothing.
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

// What the icon of a host whose id is not known yet is: 16 small dots, none on, in the muted colour.
const blank: Pattern = { bits: 0, hue: 0 };

export type MarkState = "idle" | "running" | "offline";

// The CSS that a running icon needs, for a page that draws one: the whole icon breathes. It animates the svg's opacity alone,
// which the compositor runs without painting on the page's main thread; a dot at a time was measured at 7 points of one core
// more than a page with no running host. Nothing breathes with Reduce Motion.
export const markStyles = `
  .host-mark[data-state="running"] { animation: host-mark-breathe 1.5s ease-in-out infinite; will-change: opacity; }
  @keyframes host-mark-breathe { 0%, 60%, 100% { opacity: 1; } 30% { opacity: 0.35; } }
  @media (prefers-reduced-motion: reduce) { .host-mark { animation: none !important; } }
`;

// What both renderers draw: the attributes of the svg, and of each of its 16 circles. An offline host's lit dots are hollow
// and grey, the way a host that cannot be reached shows.
const drawing = (hostId: string | null, size: string, state: MarkState) => {
  const { bits, hue } = hostId === null ? blank : patternOf(hostId);
  const offline = state === "offline";
  return {
    svg: {
      viewBox: "0 0 16 16",
      "aria-hidden": "true" as const,
      "data-state": state,
      style: `flex:none;display:block;width:${size};height:${size};color:${offline || hostId === null ? "var(--muted-foreground, gray)" : colour(hue)}`,
    },
    circles: Array.from({ length: SIZE }, (_, i) => {
      const on = ((bits >> i) & 1) === 1;
      return {
        cx: String(2 + (i % 4) * 4),
        cy: String(2 + (i >> 2) * 4),
        r: on ? (offline ? "1.41" : "1.72") : "0.6",
        fill: on && offline ? "none" : "currentColor",
        ...(on && offline ? { stroke: "currentColor", "stroke-width": "0.7" } : {}),
        opacity: on ? "1" : "0.55",
      };
    }),
  };
};

// The icon in a view made with effect/ui. size is a CSS length. A null id draws the blank icon.
export const markView = <Msg>(
  h: Html.H<Msg>,
  hostId: string | null,
  size = "22px",
  state: MarkState = "idle",
) => {
  const { svg, circles } = drawing(hostId, size, state);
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
  hostId: string | null,
  size = "22px",
  state: MarkState = "idle",
) => {
  const make = (name: string, attributes: Record<string, string>) => {
    const made = document.createElementNS("http://www.w3.org/2000/svg", name);
    for (const [key, value] of Object.entries(attributes)) made.setAttribute(key, value);
    return made;
  };
  const { svg, circles } = drawing(hostId, size, state);
  const made = make("svg", { class: "host-mark", ...svg });
  made.append(...circles.map((circle) => make("circle", circle)));
  return made;
};
