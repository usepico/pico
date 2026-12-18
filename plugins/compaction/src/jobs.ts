import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import type * as Scope from "effect/Scope";
import type { SessionId } from "@usepico/transcript/api";
import type { DropReason } from "./api.ts";

interface Slot {
  fiber: Fiber.Fiber<unknown, unknown> | undefined;
  stopped: DropReason | undefined;
}

export interface Started<A, E> {
  readonly fiber: Fiber.Fiber<A, E>;
  readonly stopped: () => DropReason | undefined;
}

export const sessionJobs = (scope: Scope.Scope) => {
  const running = new Map<SessionId, Slot>();
  const start = <A, E, R>(session: SessionId, job: Effect.Effect<A, E, R>) =>
    Effect.gen(function* () {
      if (running.has(session)) return undefined;
      const slot: Slot = { fiber: undefined, stopped: undefined };
      running.set(session, slot);
      const fiber = yield* Effect.forkIn(job, scope, { startImmediately: false });
      fiber.addObserver(() => {
        if (running.get(session) === slot) running.delete(session);
      });
      slot.fiber = fiber;
      if (slot.stopped !== undefined) fiber.interruptUnsafe();
      return { fiber, stopped: () => slot.stopped } satisfies Started<A, E>;
    });
  const stop = (session: SessionId, reason: DropReason) =>
    Effect.suspend(() => {
      const slot = running.get(session);
      if (slot === undefined) return Effect.void;
      slot.stopped = reason;
      return slot.fiber === undefined ? Effect.void : Fiber.interrupt(slot.fiber);
    });
  return { has: (session: SessionId) => running.has(session), start, stop };
};
