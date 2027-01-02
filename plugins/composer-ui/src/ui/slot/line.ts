import * as Schema from "effect/Schema";
import * as Atom from "effect/reactivity/Atom";
import * as UiAtom from "effect/ui/UiAtom";
import { Seq, SessionId } from "@usepico/transcript/api";
import { type Line, lineAtom, steady } from "@usepico/ui/client";

// What the composer reads of the line a window shows: whether it is the conversation, the slot it
// holds, and the version a send from the bottom field would continue.
export const ShownLine = Schema.Struct({
  live: Schema.Boolean,
  // Whether the window was just turned, and the entries and the draft have not changed since.
  announced: Schema.Boolean,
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

export const noLine: ShownLine = { live: true, announced: false, version: null, slot: null };

const said = (line: Line) => {
  const data = line.entries.find(({ seq }) => seq === line.slot?.from)?.data as
    | { readonly text?: string; readonly images?: ReadonlyArray<unknown> }
    | undefined;
  return { text: data?.text ?? "", images: data?.images?.length ?? 0 };
};

const shownOf = (line: Line): ShownLine => ({
  live: line.live,
  announced: line.announcement !== null,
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

const steadily = steady<ShownLine>();

// What the composer reads of the line of its session, which the line itself says in the task that turned it.
export const SessionShown = UiAtom.family(
  Atom.family((session: SessionId) =>
    Atom.make((get) => {
      const line = get(lineAtom(session));
      return steadily(session, line === undefined ? noLine : shownOf(line));
    }),
  ),
  { name: "SessionShown" },
);
