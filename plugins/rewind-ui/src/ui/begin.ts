import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Command from "effect/ui/Command";
import { Input } from "@usepico/loop/api";
import { type Entry, Seq, SessionId } from "@usepico/transcript/api";
import { type DraftImage, DraftImageId, Drafts, Entries, startEdit } from "@usepico/ui/client";

const decodeInput = Schema.decodeUnknownOption(Input);

// The user's own message at seq: a notice is another plugin's information, not something to edit.
export const messageOf = (entry: Entry) =>
  Option.filter(
    entry.kind === "input" ? decodeInput(entry.data) : Option.none(),
    ({ notice }) => notice !== true,
  );

const messageAt = (entries: ReadonlyArray<Entry>, seq: Seq) => {
  const entry = entries.find((each) => each.seq === seq);
  return entry === undefined ? Option.none() : messageOf(entry);
};

export class BeginEdit extends Command.Service<BeginEdit>()("pico/rewind-ui/BeginEdit", {
  args: { session: SessionId, input: Seq },
}) {}

// Puts the message in the session's draft from the entries this window holds, so it asks pico for nothing.
export const beginEdit = Effect.gen(function* () {
  const drafts = yield* Drafts;
  const entries = yield* Entries;
  return (session: SessionId, input: Seq) =>
    Effect.gen(function* () {
      const held = yield* Stream.runHead(entries.of(session));
      const message = Option.flatMap(held, (all) => messageAt(all, input));
      if (Option.isNone(message)) return;
      const { text, images = [] } = message.value;
      const sent: ReadonlyArray<DraftImage> = images.map((image, at) => ({
        id: DraftImageId.make(`sent-${input}-${at}`),
        name: `Image ${at + 1}`,
        sent: image,
      }));
      yield* drafts.update(session, (draft) => startEdit(draft, { input, text, images: sent }));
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
