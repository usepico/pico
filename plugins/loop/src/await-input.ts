import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import { Actions } from "@usepico/kernel-api";
import { type Seq, type SessionId, TranscriptApi } from "@usepico/transcript/api";
import type { LoopApi } from "./api.ts";
import { firstInputAfter, seenBy } from "./run/run-marks.ts";

const inputAfter = (session: SessionId, after: Seq | undefined) =>
  Effect.gen(function* () {
    if ((yield* Actions.call(TranscriptApi.actions.session, { session })) === null)
      return { _tag: "NoSession" } as const;
    const input = yield* firstInputAfter(session, after);
    return input === undefined ? undefined : ({ _tag: "Arrived", seq: input } as const);
  });

export const awaitInput = (changed: PubSub.PubSub<SessionId>) => {
  const firstLook = (session: SessionId) =>
    Effect.gen(function* () {
      const { last: start } = yield* Actions.call(TranscriptApi.actions.read, {
        session,
        order: "desc",
        limit: 1,
      });
      const changes = yield* PubSub.subscribe(changed);
      const seen = yield* Effect.catchTag(seenBy(session), "SchemaError", Effect.die);
      const after = seen === undefined || start === null ? undefined : seen < start ? seen : start;
      return { changes, after };
    });
  return ({ session, timeout }: (typeof LoopApi.actions)["await-input"]["input"]["Type"]) =>
    Effect.scoped(
      Effect.gen(function* () {
        const looked = firstLook(session);
        const arrival = Effect.gen(function* () {
          const { changes, after } = yield* looked;
          while (true) {
            const now = yield* inputAfter(session, after);
            if (now !== undefined) return now;
            yield* Effect.repeat(PubSub.take(changes), {
              until: (changedSession) => changedSession === session,
            });
          }
        });
        return Option.getOrElse(
          yield* Effect.timeoutOption(arrival, Duration.seconds(timeout)),
          () => ({ _tag: "TimedOut" }) as const,
        );
      }),
    );
};
