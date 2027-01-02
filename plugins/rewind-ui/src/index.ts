import * as Effect from "effect/Effect";
import * as Semaphore from "effect/Semaphore";
import { Actions, Plugin } from "@usepico/kernel-api";
import { type InputId, LoopApi } from "@usepico/loop/api";
import { RewindApi } from "@usepico/rewind/api";
import type { Seq, SessionId } from "@usepico/transcript/api";
import { UiApi } from "@usepico/ui/api";
import { ComposerUiApi } from "@usepico/composer-ui/api";
import { ConversationUiApi } from "@usepico/conversation-ui/api";
import { RewindUiApi } from "./api.ts";

export const rewindUi = Plugin.define(RewindUiApi, {
  requires: [UiApi, ComposerUiApi, ConversationUiApi, LoopApi, RewindApi],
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
      const takeBack = (session: SessionId, id: InputId, after: Seq) =>
        Effect.gen(function* () {
          while (true) {
            const answer = yield* Actions.call(RewindApi.actions.to, { session, id, after });
            if (answer._tag === "Rewound" || answer._tag === "Duplicate")
              return { _tag: "TakenBack" } as const;
            if (answer._tag !== "Busy") return answer;
            yield* Actions.call(LoopApi.actions.interrupt, { session });
          }
        });
      return {
        "take-back": {
          run: ({ session, id, after }) =>
            alone(session, Effect.uninterruptible(takeBack(session, id, after))),
        },
      };
    }),
});

export default rewindUi;
