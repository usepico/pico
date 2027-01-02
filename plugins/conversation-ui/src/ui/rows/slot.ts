import * as Schema from "effect/Schema";
import * as Atom from "effect/reactivity/Atom";
import * as UiAtom from "effect/ui/UiAtom";
import { Seq, SessionId } from "@usepico/transcript/api";
import { lineAtom, steady } from "@usepico/ui/client";

export const ShownSlot = Schema.NullOr(
  Schema.Struct({
    from: Seq,
    place: Schema.NullOr(Seq),
    holds: Schema.Literals(["Editing", "Unsent"]),
    // Whether the composer of the slot draws a row of its own under the message: an edit, or a message that failed.
    row: Schema.Boolean,
  }),
);
export type ShownSlot = typeof ShownSlot.Type;

const steadily = steady<ShownSlot>();

// The slot of the line this window shows: the user row of slot.from draws the edit or unsent message there.
export const SessionSlot = UiAtom.family(
  Atom.family((session: SessionId) =>
    Atom.make((get): ShownSlot => {
      const held = get(lineAtom(session))?.slot ?? null;
      return steadily(
        session,
        held === null
          ? null
          : {
              from: held.from,
              place: held.place,
              holds: held.holds._tag,
              row: held.holds._tag === "Editing" || held.holds.message.state._tag !== "Sending",
            },
      );
    }),
  ),
  { name: "SessionSlot" },
);
