import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Latch from "effect/Latch";
import type { SessionId } from "@pico/plugin-api";

// The supervisor sends SIGTERM at most 1 s after it answers a restart.
export const holdLimit = Duration.seconds(5);

export interface RestartHold {
  readonly requested: <A, E, R>(
    run: SessionId | undefined,
    request: Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, E, R>;
  readonly step: (session: SessionId) => Effect.Effect<void>;
  readonly reached: Effect.Effect<void>;
}

export const restartHold: Effect.Effect<RestartHold> = Effect.gen(function* () {
  const settled = yield* Latch.make(true);
  const owed = new Map<SessionId, number>();
  let until: number | undefined;
  const owe = (run: SessionId, count: number) =>
    Effect.sync(() => {
      if (count > 0) owed.set(run, count);
      else owed.delete(run);
      if (owed.size === 0) settled.openUnsafe();
      else settled.closeUnsafe();
    });
  const taken = Effect.map(Clock.currentTimeMillis, (now) => {
    until = now + Duration.toMillis(holdLimit);
  });
  return {
    requested: (run, request) =>
      run === undefined
        ? Effect.tap(request, () => taken)
        : Effect.uninterruptibleMask((restore) =>
            Effect.andThen(owe(run, (owed.get(run) ?? 0) + 1), restore(request)).pipe(
              Effect.onExit((exit) =>
                Exit.isSuccess(exit) ? taken : owe(run, (owed.get(run) ?? 0) - 1),
              ),
            ),
          ),
    step: (session) =>
      Effect.gen(function* () {
        if (owed.has(session)) yield* owe(session, 0);
        if (until === undefined) return;
        const left = until - (yield* Clock.currentTimeMillis);
        if (left > 0) yield* Effect.sleep(left);
      }),
    reached: Effect.asVoid(Effect.timeoutOption(settled.await, holdLimit)),
  };
});
