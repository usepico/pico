import * as Effect from "effect/Effect";
import * as Semaphore from "effect/Semaphore";
import { Actions, Plugin } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { hiddenFrom, markerKind, RewindApi, rangesOf } from "@usepico/rewind/api";
import { type Entry, Seq, type SessionId, TranscriptApi } from "@usepico/transcript/api";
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

const isInput = (session: SessionId, input: Seq) =>
  Effect.map(
    Actions.call(TranscriptApi.actions.read, {
      session,
      where: { _tag: "In", field: "kind", values: ["input"] },
      ...(input === 0 ? {} : { after: Seq.make(input - 1) }),
      limit: 1,
    }),
    ({ entries }) => entries[0]?.seq === input,
  );

export const rewindUi = Plugin.define(RewindUiApi, {
  requires: [UiApi, ComposerUiApi, ConversationUiApi, LoopApi, RewindApi, TranscriptApi],
  setup: () =>
    Effect.sync(() => {
      const locks = new Map<SessionId, { readonly lock: Semaphore.Semaphore; users: number }>();
      const alone = <A, E, R>(session: SessionId, effect: Effect.Effect<A, E, R>) =>
        Effect.acquireUseRelease(
          Effect.sync(() => {
            const gate = locks.get(session) ?? { lock: Semaphore.makeUnsafe(1), users: 0 };
            gate.users += 1;
            locks.set(session, gate);
            return gate;
          }),
          (gate) => gate.lock.withPermit(effect),
          (gate) =>
            Effect.sync(() => {
              gate.users -= 1;
              if (gate.users === 0) locks.delete(session);
            }),
        );
      const takeBack = (session: SessionId, input: Seq) =>
        Effect.gen(function* () {
          while (true) {
            const answer = yield* Actions.call(RewindApi.actions.to, { session, input });
            if (answer._tag === "Rewound" || answer._tag === "Hidden")
              return { _tag: "TakenBack" } as const;
            if (answer._tag !== "Busy") return answer;
            if (yield* isHidden(session, input)) return { _tag: "TakenBack" } as const;
            if (!(yield* isInput(session, input))) return { _tag: "NotAnInput" } as const;
            yield* Actions.call(LoopApi.actions.interrupt, { session });
          }
        });
      return {
        "take-back": {
          run: ({ session, input }) =>
            alone(session, Effect.uninterruptible(takeBack(session, input))),
        },
      };
    }),
});

export default rewindUi;
