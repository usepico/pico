import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Query from "effect/ui/Query";
import { Seq, SessionId } from "@usepico/transcript/api";
import { Lines } from "@usepico/ui/client";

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

// The slot of the line this window shows: the user row of slot.from draws the edit or unsent message there.
export class SlotOf extends Query.StreamService<SlotOf>()("pico/conversation-ui/Slot", {
  args: { session: SessionId },
  success: ShownSlot,
  error: Schema.Never,
}) {}

export const slot = SlotOf.toLayer(
  Lines.useSync(
    (lines) =>
      ({ session }) =>
        lines.of(session).pipe(
          Stream.map(({ slot: held }): ShownSlot =>
            held === null
              ? null
              : {
                  from: held.from,
                  place: held.place,
                  holds: held.holds._tag,
                  row: held.holds._tag === "Editing" || held.holds.message.state._tag !== "Sending",
                },
          ),
          Stream.changesWith((a, b) => JSON.stringify(a) === JSON.stringify(b)),
          Stream.catch(() => Stream.empty),
        ),
  ),
);
