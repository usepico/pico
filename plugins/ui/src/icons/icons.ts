import * as Schema from "effect/Schema";
import { addedOutsideOwnPrefix, bind, define, type Ran } from "../hook.ts";
import { iconSet } from "./icon-set.ts";

const IconName = Schema.String.check(
  Schema.isPattern(/^[a-z0-9]+(-[a-z0-9]+)*$/, {
    expected: "lowercase words joined by -, such as chevron-down",
  }),
);

const numbersOf: Record<string, number> = {
  M: 2,
  L: 2,
  T: 2,
  H: 1,
  V: 1,
  C: 6,
  S: 4,
  Q: 4,
  A: 7,
  Z: 0,
};

const spaces = /\s*/y;
const number = /[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?/y;
const flag = /[01]/y;

const readAt = (pattern: RegExp, data: string, at: number): number => {
  pattern.lastIndex = at;
  return pattern.test(data) ? pattern.lastIndex : -1;
};

// A path draws when it follows the SVG path grammar: it starts with a move, every command has whole
// groups of numbers (an arc's two flags may be written without a separator, as in a1 1 0 01.5.5),
// a comma sits only between two numbers and at most one at a time, and a command other than a move,
// or a second pair after the move, makes a line.
const draws = (data: string): boolean => {
  let at = readAt(spaces, data, 0);
  let lines = false;
  if (!/^[Mm]/.test(data.slice(at))) return false;
  while (at < data.length) {
    const command = (data[at] ?? "").toUpperCase();
    const count = numbersOf[command];
    if (count === undefined) return false;
    at = readAt(spaces, data, at + 1);
    let comma = false;
    for (let group = 0; count > 0 && (group === 0 || /[\d.+-]/.test(data[at] ?? "")); group++) {
      lines ||= command !== "M" || group > 0;
      for (let index = 0; index < count; index++) {
        const isFlag = command === "A" && (index === 3 || index === 4);
        at = readAt(isFlag ? flag : number, data, at);
        if (at < 0) return false;
        at = readAt(spaces, data, at);
        comma = data[at] === ",";
        if (comma) at = readAt(spaces, data, at + 1);
      }
    }
    if (comma) return false;
  }
  return lines;
};

const PathData = Schema.String.check(
  Schema.makeFilter(draws, {
    expected: "SVG path data that starts with a move and draws, such as M5 12h14, with no markup",
  }),
);

const Paths = Schema.Array(PathData).check(Schema.isMinLength(1));

const Stroke = Schema.Struct({ paint: Schema.Literal("stroke"), paths: Paths });

const Fill = Schema.Struct({
  paint: Schema.Literal("fill"),
  viewBox: Schema.String.check(
    Schema.isPattern(
      /^-?\d+(\.\d+)? -?\d+(\.\d+)? (0*[1-9]\d*(\.\d+)?|0\.\d*[1-9]\d*) (0*[1-9]\d*(\.\d+)?|0\.\d*[1-9]\d*)$/,
      {
        expected:
          "four numbers separated by spaces, min-x min-y width height, with width and height above 0",
      },
    ),
  ),
  paths: Paths,
});

export const Drawing = Schema.Union([Stroke, Fill]);
export type Drawing = typeof Drawing.Type;

const Drawings = Schema.Record(Schema.String, Drawing).check(Schema.isPropertyNames(IconName));
type Drawings = typeof Drawings.Type;

const defaults: Drawings = iconSet;

const outsideOwnPrefix = (ran: Ran<Drawings>): string | undefined => {
  const added = addedOutsideOwnPrefix(ran);
  return added === undefined
    ? undefined
    : `added the icon ${added.name}, which is outside ${added.prefix}`;
};

export const Icons = {
  ...bind(
    "pico/ui",
    "icons",
    define({
      description:
        'The icons the window draws, by name, each as path data. { paint: "stroke", paths } is a line drawing on a 24 by 24 canvas, which the window strokes in the current text color with the width of the icon-stroke token of pico/ui\'s Theme, so a theme plugin changes the width of every icon with one token. { paint: "fill", viewBox, paths } is a filled drawing on the canvas viewBox gives, such as "0 0 256 256", which the window scales to the icon\'s box. The value starts as pico/ui\'s defaults, Icons.defaults, the icons pico\'s own windows and plugins draw. A handler may replace any icon, and adds names only under its own plugin name with / as -, such as acme-db-ui-table for acme/db-ui; a handler that adds another name, throws or returns a value the schema rejects is skipped. A handler sees the icons earlier stages and earlier plugin names left, so a plugin that adds an icon for others to replace adds it at init and the others replace it at filter. A handler returns the whole value, so it spreads the one it got: a default icon it leaves out goes back to pico/ui\'s drawing, and the icon of another plugin that it leaves out is gone. A replaced icon changes in the icons already on screen, without a reload.',
      value: Drawings,
      onFailure: "skip",
      defaults,
      check: outsideOwnPrefix,
    }),
  ),
  defaults,
};
