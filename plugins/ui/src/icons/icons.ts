import * as Schema from "effect/Schema";
import { addedOutsideOwnPrefix, bind, define, type Ran } from "../hook.ts";
import { iconSet } from "./icon-set.ts";

const IconName = Schema.String.check(
  Schema.isPattern(/^[a-z0-9]+(-[a-z0-9]+)*$/, {
    expected: "lowercase words joined by -, such as chevron-down",
  }),
);

const token = /[A-Za-z]|[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/g;

const isNumber = (each: string | undefined) => each !== undefined && !/^[A-Za-z]/.test(each);

// A path draws when it starts with a move and numbers, every command but Z has numbers, and a
// line-like command follows, or the move itself has more than one pair, which the rest of the pairs
// draw as lines.
const draws = (data: string): boolean => {
  if (data.replace(token, "").replace(/[\s,]/g, "") !== "") return false;
  const tokens = data.match(token) ?? [];
  const startsWithMove = /^[Mm]$/.test(tokens[0] ?? "") && isNumber(tokens[1]);
  const linesFollow =
    tokens.some((each) => /^[LlHhVvCcSsQqTtAa]$/.test(each)) || isNumber(tokens[3]);
  return (
    startsWithMove &&
    linesFollow &&
    tokens.every(
      (each, at) =>
        isNumber(each) ||
        (/^[MmLlHhVvCcSsQqTtAa]$/.test(each) && isNumber(tokens[at + 1])) ||
        /^[Zz]$/.test(each),
    )
  );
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
    Schema.isPattern(/^0 0 [1-9]\d*(\.\d+)? [1-9]\d*(\.\d+)?$/, {
      expected: "a square or rectangular canvas from the origin, such as 0 0 256 256",
    }),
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
        'The icons the window draws, by name, each as path data. { paint: "stroke", paths } is a line drawing on a 24 by 24 canvas, which the window strokes in the current text color with the width of the icon-stroke token of pico/ui\'s Theme, so a theme plugin changes the width of every icon with one token. { paint: "fill", viewBox, paths } is a filled drawing on the canvas viewBox gives, such as "0 0 256 256", which the window scales to the icon\'s box. The value starts as pico/ui\'s defaults, Icons.defaults, the icons pico\'s own windows and plugins draw. A handler may replace any icon, and adds names only under its own plugin name with / as -, such as acme-db-ui-table for acme/db-ui; a handler that adds another name, throws or returns a value the schema rejects is skipped. A handler sees the icons earlier stages and earlier plugin names left, so a plugin that adds an icon for others to replace adds it at init and the others replace it at filter. A default icon that the value leaves out keeps its default. A replaced icon changes in the icons already on screen, without a reload.',
      value: Drawings,
      onFailure: "skip",
      defaults,
      check: outsideOwnPrefix,
    }),
  ),
  defaults,
};
