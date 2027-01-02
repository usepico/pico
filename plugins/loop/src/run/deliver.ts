import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as PubSub from "effect/PubSub";
import { Actions } from "@usepico/kernel-api";
import { type Seq, type SessionId, TranscriptApi } from "@usepico/transcript/api";
import type { archivedRuns } from "../archived-runs.ts";
import { deliveryOf, entriesOf, type Sender, startWithin } from "../delivery.ts";
import { type Input, newEntry } from "../entry.ts";
import type { InputId } from "../input-id.ts";
import type { ResumeGate } from "./resume-gate.ts";
import type { Run } from "./run-fibers.ts";
import { stateOf } from "./run-marks.ts";

interface Deliveries {
  readonly recovered: Deferred.Deferred<void>;
  readonly gate: ResumeGate;
  readonly fibers: {
    readonly offer: (run: Run) => Effect.Effect<void>;
    readonly find: (session: SessionId, resume: boolean) => Effect.Effect<void>;
  };
  readonly archivedHook: ReturnType<typeof archivedRuns>["archivedHook"];
  readonly changed: PubSub.PubSub<SessionId>;
}

export const delivering =
  ({ recovered, gate, fibers, archivedHook, changed }: Deliveries) =>
  (session: SessionId, id: InputId, data: typeof Input.Type, sender: Sender) => {
    let writing: { readonly start: Seq | undefined } | undefined;
    return Effect.gen(function* () {
      yield* Deferred.await(recovered);
      const input = newEntry.input(id, data);
      while (true) {
        writing = undefined;
        const { state, last } = yield* stateOf(session);
        const delivery = deliveryOf(state, sender);
        if (delivery._tag === "Refuse") return { _tag: "NoSession" } as const;
        const within = yield* startWithin(session, data.start, last);
        if (within._tag === "NoSession") return within;
        writing = { start: delivery._tag === "Join" ? delivery.start : undefined };
        const answer = yield* Actions.call(TranscriptApi.actions.write, {
          session,
          entries: entriesOf(delivery, input),
          expect: { last },
        });
        if (answer._tag === "NoSession") return answer;
        if (answer._tag === "Duplicate") return { _tag: "Duplicate", seq: answer.seq } as const;
        if (answer._tag === "Conflict") continue;
        const seq = answer.seqs[delivery._tag === "Unarchive" ? 1 : 0];
        if (seq === undefined) return yield* Effect.die("the transcript wrote no input");
        switch (delivery._tag) {
          case "Join":
            if (sender === "send" && gate.wake(session))
              yield* fibers.offer({ session, start: delivery.start, resume: true });
            return { _tag: "Sent", seq } as const;
          case "Hold":
            return { _tag: "Held", seq } as const;
          case "Start":
          case "Unarchive": {
            const start = answer.seqs.at(-1);
            if (start === undefined) return yield* Effect.die("the transcript wrote no run-start");
            if (sender === "send") gate.wake(session);
            yield* fibers.offer({ session, start, resume: false });
            if (delivery._tag === "Unarchive") yield* archivedHook(session, false);
            return { _tag: "Sent", seq } as const;
          }
        }
      }
    }).pipe(
      Effect.onError(() => {
        const held = !gate.allows(session);
        if (sender === "send" && writing !== undefined) {
          gate.wake(session);
          if (writing.start !== undefined)
            return fibers.offer({ session, start: writing.start, resume: held });
        }
        return fibers.find(session, held);
      }),
      Effect.ensuring(PubSub.publish(changed, session)),
    );
  };
