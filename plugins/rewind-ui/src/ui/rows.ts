import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { type Row, rowTypes, SeedData } from "@usepico/conversation-ui/api";
import { markerKind, rangesOf, visibilityOf } from "@usepico/rewind/api";
import { Seq } from "@usepico/transcript/api";

const decodeSeed = Schema.decodeUnknownOption(SeedData);
const Started = Schema.Struct({ start: Seq });
const decodeStarted = Schema.decodeUnknownOption(Started);

const seedOf = (row: Row) =>
  row.type === rowTypes.entry ? Option.getOrUndefined(decodeSeed(row.data)) : undefined;

// What a row stands for in the rule of pico/rewind: a notice row is an input that carries its start, every
// other row counts by its seq alone.
const entryOf = (row: Row) => {
  const seq = row.seqs[0];
  if (seq === undefined) return undefined;
  const start = row.type === rowTypes.notice ? decodeStarted(row.data) : Option.none();
  return Option.isSome(start)
    ? { seq, kind: "input", data: { notice: true, start: start.value.start } }
    : { seq, kind: "row", data: null };
};

// Drops the rewind entries and every row that a rewind left out, as the model's request does. A job report
// that pico/rewind keeps stays.
export const hideRewound = (rows: ReadonlyArray<Row>): ReadonlyArray<Row> => {
  const ranges = rangesOf(
    rows.flatMap((row) => {
      const seed = seedOf(row);
      const seq = row.seqs[0];
      return seed === undefined || seq === undefined
        ? []
        : [{ seq, kind: seed.kind, data: seed.data }];
    }),
  );
  return rows.filter((row) => {
    if (seedOf(row)?.kind === markerKind) return false;
    const entry = entryOf(row);
    return entry === undefined || visibilityOf(ranges, entry) !== "hidden";
  });
};
