import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Command from "effect/ui/Command";
import { Input } from "@usepico/loop/api";
import { treeOf } from "@usepico/rewind/api";
import { type Entry, Seq, SessionId } from "@usepico/transcript/api";
import { type DraftImage, DraftImageId, Drafts, Lines, openEdit, View } from "@usepico/ui/client";

const decodeInput = Schema.decodeUnknownOption(Input);

// The input of an entry, none for another kind. The tree gives a notice no place and no tip, so the
// callers reach no notice here.
export const messageOf = (entry: Entry) =>
  entry.kind === "input" ? decodeInput(entry.data) : Option.none();

export class BeginEdit extends Command.Service<BeginEdit>()("pico/rewind-ui/BeginEdit", {
  args: { session: SessionId, input: Seq },
}) {}

// Opens the edit of a message at its place and turns this window to it, from the entries the window
// holds, so it asks pico for nothing and writes nothing to the session. An edit already at the place stays.
export const beginEdit = Effect.gen(function* () {
  const drafts = yield* Drafts;
  const lines = yield* Lines;
  return (session: SessionId, input: Seq) =>
    Effect.gen(function* () {
      const held = yield* lines.entries(session);
      const entry = held.find((each) => each.seq === input);
      const message = entry === undefined ? Option.none() : messageOf(entry);
      const place = treeOf(held).place(input);
      if (Option.isNone(message) || place === undefined) return;
      const { text, images = [] } = message.value;
      const sent: ReadonlyArray<DraftImage> = images.map((image, at) => ({
        id: DraftImageId.make(`sent-${input}-${at}`),
        name: `Image ${at + 1}`,
        sent: image,
      }));
      yield* drafts.update(session, (draft) =>
        openEdit(draft, { place, from: input, text, images: sent }),
      );
      yield* lines.turn(session, View.Edit({ from: input }));
    }).pipe(Effect.ignore);
});

export const begin = BeginEdit.toLayer(
  Effect.map(
    beginEdit,
    (run) =>
      ({ session, input }) =>
        run(session, input),
  ),
);
