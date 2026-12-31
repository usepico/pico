import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { Opened, Row } from "../../key.ts";

const Rows = Schema.Array(
  Schema.Struct({
    id: Schema.String,
    label: Schema.String,
    detail: Schema.optionalKey(Schema.String),
    group: Schema.optionalKey(Schema.String),
    text: Schema.optionalKey(Schema.String),
    marks: Schema.optionalKey(Schema.Array(Schema.Tuple([Schema.Int, Schema.Int]))),
  }),
);

const marksFit = ({ label, marks = [] }: Row) =>
  marks.every(
    ([from, to], at) =>
      0 <= from &&
      from < to &&
      to <= label.length &&
      (at === 0 || (marks[at - 1] as readonly [number, number])[1] <= from),
  );
const decodeRows = Schema.decodeUnknownOption(Rows);

// The rows a popup answered, or undefined when they are not rows the list can draw.
export const rowsOf = (answered: unknown): ReadonlyArray<Row> | undefined => {
  const rows = Option.getOrUndefined(decodeRows(answered));
  return rows?.every(marksFit) === true ? rows : undefined;
};

export const isRange = (text: string, opened: unknown): opened is Opened => {
  if (typeof opened !== "object" || opened === null) return false;
  const { from, to, query, next } = opened as Partial<Record<keyof Opened, unknown>>;
  return (
    typeof from === "number" &&
    typeof to === "number" &&
    Number.isInteger(from) &&
    Number.isInteger(to) &&
    from >= 0 &&
    from <= to &&
    to <= text.length &&
    typeof query === "string" &&
    typeof next === "string"
  );
};
