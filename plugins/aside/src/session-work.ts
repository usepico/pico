import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import { type ActionFailed, Actions } from "@usepico/kernel-api";
import { type Seq, type SessionId, TranscriptApi } from "@usepico/transcript/api";

const noSession = { _tag: "NoSession" } as const;

// A session recreated after a delete keeps the id; the seq of its first entry tells the two apart.
const originOf = (session: SessionId) =>
  Effect.map(
    Actions.call(TranscriptApi.actions.read, { session, limit: 1 }),
    ({ entries }) => entries[0]?.seq,
  );

export const sessionWork = () => {
  const running = new Map<SessionId, Set<Fiber.Fiber<unknown, unknown>>>();
  const deleted = new Set<Seq>();
  const run = <A, E, R>(session: SessionId, effect: Effect.Effect<A, E, R>) =>
    Effect.gen(function* () {
      const fibers = running.get(session) ?? new Set();
      running.set(session, fibers);
      const fiber: Fiber.Fiber<A | typeof noSession, E | ActionFailed> = yield* Effect.forkChild(
        Effect.flatMap(originOf(session), (origin): Effect.Effect<A | typeof noSession, E, R> =>
          origin !== undefined && deleted.has(origin) ? Effect.succeed(noSession) : effect,
        ).pipe(
          Effect.ensuring(
            Effect.sync(() => {
              fibers.delete(fiber);
              if (fibers.size === 0 && running.get(session) === fibers) running.delete(session);
            }),
          ),
        ),
        { startImmediately: false },
      );
      fibers.add(fiber);
      const exit = yield* Fiber.await(fiber);
      if (Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)) return noSession;
      return yield* exit;
    });
  const stop = (session: SessionId) =>
    Effect.gen(function* () {
      const origin = yield* originOf(session);
      if (origin !== undefined) deleted.add(origin);
      yield* Fiber.interruptAll([...(running.get(session) ?? [])]);
    });
  return { run, stop };
};
