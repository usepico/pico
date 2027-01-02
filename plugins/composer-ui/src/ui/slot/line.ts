import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Query from "effect/ui/Query";
import { Seq, SessionId } from "@usepico/transcript/api";
import { type Line, Lines } from "@usepico/ui/client";

// What the composer reads of the line a window shows: whether it is the conversation, the slot it
// holds, and the version a send from the bottom field would continue.
export const ShownLine = Schema.Struct({
  live: Schema.Boolean,
  version: Schema.NullOr(Schema.Int),
  slot: Schema.NullOr(
    Schema.Struct({
      from: Seq,
      place: Schema.NullOr(Seq),
      holds: Schema.Literals(["Editing", "Unsent"]),
      // What the message at from said, to tell an edit that changed nothing.
      text: Schema.String,
      images: Schema.Int,
    }),
  ),
});
export type ShownLine = typeof ShownLine.Type;

export const noLine: ShownLine = { live: true, version: null, slot: null };

const said = (line: Line) => {
  const data = line.entries.find(({ seq }) => seq === line.slot?.from)?.data as
    | { readonly text?: string; readonly images?: ReadonlyArray<unknown> }
    | undefined;
  return { text: data?.text ?? "", images: data?.images?.length ?? 0 };
};

const shownOf = (line: Line): ShownLine => ({
  live: line.live,
  version: line.version,
  slot:
    line.slot === null
      ? null
      : {
          from: line.slot.from,
          place: line.slot.place,
          holds: line.slot.holds._tag,
          ...said(line),
        },
});

export class LineOf extends Query.StreamService<LineOf>()("pico/composer-ui/Line", {
  args: { session: SessionId },
  success: ShownLine,
  error: Schema.Never,
}) {}

export const line = LineOf.toLayer(
  Lines.useSync(
    (lines) =>
      ({ session }) =>
        lines.of(session).pipe(
          Stream.map(shownOf),
          Stream.changesWith((a, b) => JSON.stringify(a) === JSON.stringify(b)),
          Stream.catch(() => Stream.succeed(noLine)),
        ),
  ),
);
