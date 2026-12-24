import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { Actions } from "@usepico/kernel-api";
import { type Entry, Seq, type SessionId, TranscriptApi } from "@usepico/transcript/api";
import type { ConversationUiApi } from "./api.ts";
import { outlined, withoutNative } from "./outline.ts";

const itemSize = 1_000;

const read = (input: typeof TranscriptApi.actions.read.input.Type) =>
  Actions.call(TranscriptApi.actions.read, input);

// The entries after a seq, or null for a session that does not exist, which follow answers with the
// failure it gives any other fault.
const followed = (session: SessionId, after: Seq) =>
  Actions.subscribe(TranscriptApi.actions.follow, { session, after }).pipe(
    Effect.catch((failed) =>
      Effect.flatMap(Actions.call(TranscriptApi.actions.session, { session }), (found) =>
        found === null ? Effect.succeed(null) : Effect.fail(failed),
      ),
    ),
  );

// Each item costs a client on a phone network one round trip, so the stored entries go out in pages
// read at once, and those committed while an item was on its way go out together in the next.
// follow holds on to the session it starts on. The pages come after it and end at a seq from before
// it, so once the session is replaced they are empty: seqs are never used again.
export const outline = ({
  session,
  after: held = Seq.make(0),
}: typeof ConversationUiApi.actions.outline.input.Type) =>
  Effect.gen(function* () {
    const last = (yield* read({ session, limit: 1 })).last ?? Seq.make(0);
    const committed = yield* followed(session, Seq.make(Math.max(last, held)));
    if (committed === null) return Stream.empty;
    const stored = Stream.paginate(held, (after) =>
      Effect.map(
        read({ session, after, before: Seq.make(last + 1), limit: itemSize }),
        ({ entries }) => {
          const newest = entries.at(-1);
          const more = newest !== undefined && newest.seq < last;
          return [[entries.map(outlined)], more ? Option.some(newest.seq) : Option.none()] as const;
        },
      ),
    );
    return Stream.concat(
      stored,
      committed.pipe(Stream.map(outlined), Stream.buffer({ capacity: itemSize }), Stream.chunks),
    );
  });

export const details = ({ session, seqs }: typeof ConversationUiApi.actions.details.input.Type) => {
  const wanted = new Set<Entry["seq"]>(seqs);
  const [oldest, newest] = [Math.min(...seqs), Math.max(...seqs)];
  return read({
    session,
    after: Seq.make(Math.max(0, oldest - 1)),
    before: Seq.make(newest + 1),
    limit: newest - oldest + 1,
  }).pipe(
    Effect.map(({ entries }) => entries.filter(({ seq }) => wanted.has(seq)).map(withoutNative)),
  );
};

export const gone = ({ sessions }: typeof ConversationUiApi.actions.gone.input.Type) =>
  Effect.map(
    Actions.subscribe(TranscriptApi.actions.sessions, {}),
    Stream.mapAccum(
      () => new Set<SessionId>(sessions),
      (held, list) => {
        const there = new Set(list.map(({ id }) => id));
        const left = new Set([...held].filter((id) => there.has(id)));
        const lost = [...held].filter((id) => !there.has(id));
        return [left, lost.length === 0 ? [] : [lost]] as const;
      },
    ),
  );
