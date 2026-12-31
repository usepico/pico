import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { ImageRef } from "@usepico/images/api";
import { type Row, rowTypes } from "@usepico/conversation-ui/api";
import { parseMentions } from "@usepico/mentions/api";
import type { Seq } from "@usepico/transcript/api";

export interface Tick {
  readonly seq: Seq;
  readonly text: string;
}

const Said = Schema.Struct({
  text: Schema.String,
  images: Schema.optionalKey(Schema.Array(ImageRef)),
});

const decodeSaid = Schema.decodeUnknownOption(Said);

// The message as the person reads it: each mention is its label with an @, as its chip shows. A message
// with images only is how many images it has.
export const textOf = ({ text, images = [] }: typeof Said.Type): string => {
  let shown = "";
  let from = 0;
  for (const { start, end, label } of parseMentions(text)) {
    shown += `${text.slice(from, start)}@${label}`;
    from = end;
  }
  shown += text.slice(from);
  if (shown.trim() !== "" || images.length === 0) return shown;
  return images.length === 1 ? "1 image" : `${images.length} images`;
};

const made = new WeakMap<ReadonlyArray<Row>, ReadonlyArray<Tick>>();

// Kept for the array of rows it was made from, as the rail draws again at every change of the reading
// position and the rows stay the same.
export const ticksOf = (rows: ReadonlyArray<Row>): ReadonlyArray<Tick> => {
  const known = made.get(rows);
  if (known !== undefined) return known;
  const ticks = rows.flatMap((row) => {
    const seq = row.seqs[0];
    const said = row.type === rowTypes.user ? decodeSaid(row.data) : Option.none();
    return seq === undefined || Option.isNone(said) ? [] : [{ seq, text: textOf(said.value) }];
  });
  made.set(rows, ticks);
  return ticks;
};

// The index of the current tick: the last user row at or before the row at `at` in the order of rows, else
// the first.
export const currentOf = (rows: ReadonlyArray<Row>, ticks: ReadonlyArray<Tick>, at: Seq | null) => {
  const reading = rows.findIndex((row) => row.seqs[0] === at);
  if (reading < 0) return 0;
  const through = new Set(rows.slice(0, reading + 1).map((row) => row.seqs[0]));
  return Math.max(
    0,
    ticks.findLastIndex(({ seq }) => through.has(seq)),
  );
};
