import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import type { SessionId } from "@usepico/transcript/api";

const noSession = { _tag: "NoSession" } as const;

export const sessionWork = () => {
  const running = new Map<SessionId, Set<Fiber.Fiber<unknown, unknown>>>();
  const deleted = new Set<SessionId>();
  const run = <A, E, R>(session: SessionId, effect: Effect.Effect<A, E, R>) =>
    Effect.gen(function* () {
      const fibers = running.get(session) ?? new Set();
      running.set(session, fibers);
      const work: Effect.Effect<A | typeof noSession, E, R> = deleted.has(session)
        ? Effect.succeed(noSession)
        : effect;
      const fiber: Fiber.Fiber<A | typeof noSession, E> = yield* Effect.forkChild(
        Effect.ensuring(
          work,
          Effect.sync(() => {
            fibers.delete(fiber);
            if (fibers.size === 0 && running.get(session) === fibers) running.delete(session);
          }),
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
      deleted.add(session);
      yield* Fiber.interruptAll([...(running.get(session) ?? [])]);
    });
  return { run, stop };
};
