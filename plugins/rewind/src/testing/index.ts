import * as Effect from "effect/Effect";
import { Actions } from "@usepico/kernel-api";
import { InputId } from "@usepico/loop/api";
import { type Seq, type SessionId, TranscriptApi } from "@usepico/transcript/api";
import { newUlid } from "@usepico/ulid";
import { RewindApi } from "../api.ts";

// Calls pico/rewind/to with a new id and the entry directly before the input at seq, which is how a
// caller edits a message. Answers what to answers; NotAPlace when nothing comes before the input.
export const rewindBefore = (session: SessionId, input: Seq, id?: InputId) =>
  Effect.gen(function* () {
    const {
      entries: [before],
    } = yield* Actions.call(TranscriptApi.actions.read, {
      session,
      before: input,
      order: "desc",
      limit: 1,
    });
    if (before === undefined) return { _tag: "NotAPlace" } as const;
    return yield* Actions.call(RewindApi.actions.to, {
      session,
      id: id ?? InputId.make(yield* newUlid),
      after: before.seq,
    });
  });
