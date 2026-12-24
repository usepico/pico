import * as Effect from "effect/Effect";
import { Actions } from "@usepico/kernel-api";
import type { Reply } from "@usepico/models/api";
import { type Seq, type SessionId, TranscriptApi } from "@usepico/transcript/api";
import { newEntry } from "../entry.ts";

interface Held {
  readonly session: SessionId;
  readonly start: Seq;
  readonly reply: Reply & { readonly seen: Seq };
}

// The replies whose run waits for the reply hook. Whoever ends such a run writes its reply in the
// same write as the run-end, so the reply stays before it and the run starts none of its calls.
export const heldReplies = () => {
  const replies = new Map<SessionId, Held>();
  return {
    during: <A, E, R>(held: Held, effect: Effect.Effect<A, E, R>) =>
      Effect.acquireUseRelease(
        Effect.sync(() => replies.set(held.session, held)),
        () => effect,
        () =>
          Effect.sync(() => {
            if (replies.get(held.session) === held) replies.delete(held.session);
          }),
      ),
    // The run may have written its reply already and not know it yet, so the transcript decides. Read
    // the last seq before this and expect it in the write.
    unwritten: (session: SessionId, start: Seq) =>
      Effect.gen(function* () {
        const held = replies.get(session);
        if (held?.start !== start) return [] as const;
        const { entries } = yield* Actions.call(TranscriptApi.actions.read, {
          session,
          after: held.reply.seen,
          where: { _tag: "In", field: "kind", values: ["model-result"] },
          limit: 1,
        });
        return entries.length === 0 ? ([newEntry.modelResult(held.reply)] as const) : ([] as const);
      }),
  };
};

export type HeldReplies = ReturnType<typeof heldReplies>;
