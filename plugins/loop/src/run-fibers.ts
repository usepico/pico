import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Queue from "effect/Queue";
import * as Scope from "effect/Scope";
import type { Seq, SessionId } from "@pico/plugin-transcript/api";

export interface Run {
  readonly session: SessionId;
  readonly start: Seq;
  readonly resume: boolean;
}

interface Driving {
  readonly start: Seq;
  readonly fiber: Fiber.Fiber<void>;
}

type Offer = (run: Run) => Effect.Effect<void>;

export const runFibers = <R>(drive: (run: Run, offer: Offer) => Effect.Effect<void, never, R>) =>
  Effect.gen(function* () {
    const scope = yield* Scope.Scope;
    const queue = yield* Queue.unbounded<Run>();
    const driving = new Map<SessionId, Driving>();

    const offer: Offer = (run) => Effect.asVoid(Queue.offer(queue, run));

    const forget = (run: Run) =>
      Effect.sync(() => {
        if (driving.get(run.session)?.start === run.start) driving.delete(run.session);
      });

    const start = (run: Run) =>
      Effect.uninterruptible(
        Effect.gen(function* () {
          const current = driving.get(run.session);
          if (current !== undefined && current.start >= run.start) return;
          const previous =
            current === undefined
              ? Effect.void
              : Effect.uninterruptible(Fiber.interrupt(current.fiber));
          const fiber = yield* Effect.forkIn(
            Effect.ensuring(Effect.andThen(previous, drive(run, offer)), forget(run)),
            scope,
          );
          driving.set(run.session, { start: run.start, fiber });
        }),
      );

    const stop = (session: SessionId, start?: Seq) =>
      Effect.suspend(() => {
        const current = driving.get(session);
        return current === undefined || (start !== undefined && current.start !== start)
          ? Effect.void
          : Fiber.interrupt(current.fiber);
      });

    return {
      offer,
      start,
      supervise: Effect.forever(Effect.flatMap(Queue.take(queue), start)),
      stop,
    };
  });
