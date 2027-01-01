import * as Effect from "effect/Effect";
import * as Semaphore from "effect/Semaphore";
import { Actions, Plugin } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { hiddenFrom, markerKind, RewindApi, rangesOf } from "@usepico/rewind/api";
import { type Entry, type Seq, type SessionId, TranscriptApi } from "@usepico/transcript/api";
import { UiApi } from "@usepico/ui/api";
import { ComposerUiApi } from "@usepico/composer-ui/api";
import { ConversationUiApi } from "@usepico/conversation-ui/api";
import { RewindUiApi } from "./api.ts";

const isHidden = (session: SessionId, input: Seq) =>
  Effect.gen(function* () {
    const markers: Array<Entry> = [];
    while (true) {
      const after = markers.at(-1)?.seq;
      const page = yield* Actions.call(TranscriptApi.actions.read, {
        session,
        where: { _tag: "In", field: "kind", values: [markerKind] },
        ...(after === undefined ? {} : { after }),
      });
      if (page.entries.length === 0) return hiddenFrom(rangesOf(markers), input) !== undefined;
      markers.push(...page.entries);
    }
  });

export const rewindUi = Plugin.define(RewindUiApi, {
  requires: [UiApi, ComposerUiApi, ConversationUiApi, LoopApi, RewindApi, TranscriptApi],
  setup: () =>
    Effect.gen(function* () {
      const locks = new Map<SessionId, Semaphore.Semaphore>();
      const lockOf = (session: SessionId) =>
        Effect.gen(function* () {
          const known = locks.get(session);
          if (known !== undefined) return known;
          const made = yield* Semaphore.make(1);
          locks.set(session, made);
          return made;
        });
      const takeBack = (session: SessionId, input: Seq) =>
        Effect.gen(function* () {
          while (true) {
            const answer = yield* Actions.call(RewindApi.actions.to, { session, input });
            if (answer._tag === "Rewound" || answer._tag === "Hidden")
              return { _tag: "TakenBack" } as const;
            if (answer._tag !== "Busy") return answer;
            if (yield* isHidden(session, input)) return { _tag: "TakenBack" } as const;
            yield* Actions.call(LoopApi.actions.interrupt, { session });
          }
        });
      return {
        "take-back": {
          run: ({ session, input }) =>
            Effect.flatMap(lockOf(session), (lock) =>
              lock.withPermit(Effect.uninterruptible(takeBack(session, input))),
            ),
        },
      };
    }),
});

export default rewindUi;
