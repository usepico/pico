import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Query from "effect/ui/Query";
import { Seq, SessionId } from "@usepico/transcript/api";
import { type Draft, Drafts, headOf } from "@usepico/ui/client";

// The seq from which the conversation shows dimmed: the message being edited, or the lowest message a
// send has yet to take back, which keeps the rows dimmed between the send and the rewind. A message that
// failed or was interrupted took nothing back.
const dimmedFrom = (draft: Draft): Seq | null => {
  const seqs = [
    ...(draft.edit === undefined ? [] : [draft.edit.input]),
    ...draft.messages.flatMap(({ state, replaces }) =>
      state._tag === "Sending" && replaces !== undefined ? [replaces] : [],
    ),
  ];
  return seqs.length === 0 ? null : Seq.make(Math.min(...seqs));
};

export class DimmedFrom extends Query.StreamService<DimmedFrom>()(
  "pico/conversation-ui/DimmedFrom",
  { args: { session: SessionId }, success: Schema.NullOr(Seq) },
) {}

export const dimmed = DimmedFrom.toLayer(
  Drafts.useSync(
    (drafts) =>
      ({ session }) =>
        drafts.all.pipe(
          Stream.map((all) => {
            const head = headOf(all, session);
            const draft = all.find((each) => each.session === head);
            return draft === undefined ? null : dimmedFrom(draft);
          }),
          Stream.changes,
        ),
  ),
);

export const dimmedOf = (result: AsyncResult.AsyncResult<Seq | null, unknown>) =>
  Option.getOrUndefined(Option.flatMap(AsyncResult.value(result), Option.fromNullishOr));
