import { useEffect, useMemo, useState } from "react";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import type * as Scope from "effect/Scope";

// lost completes with the failure once the connection is gone. F is how the shell describes a
// failure.
export type Attempted<F> =
  | { readonly _tag: "Connected"; readonly lost: Effect.Effect<F> }
  | { readonly _tag: "Unreachable"; readonly failure: F };

// One attempt. Its scope holds what the attempt opened, and closes once the connection is lost or
// the attempt failed.
export type Attempt<F> = Effect.Effect<Attempted<F>, never, Scope.Scope>;

export interface Down<F> {
  readonly failure: F;
  // How long the daemon has been out of reach, since the connection was lost or since the first
  // attempt when there was none.
  readonly downFor: Duration.Duration;
  // Whether a connection came up since the app started, and was lost.
  readonly lost: boolean;
}

// What the shell shows: nothing until the first attempt ends, then whether a connection is up, or
// why none is.
export type Shown<F> =
  | { readonly _tag: "Starting" }
  | { readonly _tag: "Connected" }
  | { readonly _tag: "Down"; readonly down: Down<F> };

const firstRetry = Duration.millis(250);
const lastRetry = Duration.seconds(5);

// How long to wait before the next attempt, after the given number of waits since the last
// connection, or since the app last became active.
const retryAfter = (waits: number): Duration.Duration =>
  Duration.min(Duration.times(firstRetry, 2 ** waits), lastRetry);

// Whether the app is in front. Attempts wait while it is not, and becoming active starts one at
// once.
export const makeForeground = (active: boolean) => {
  const state = Ref.makeUnsafe(active);
  const woken = Effect.runSync(Queue.sliding<void>(1));
  return {
    set: (next: boolean) => {
      const was = Effect.runSync(Ref.getAndSet(state, next));
      if (next && !was) Queue.offerUnsafe(woken, undefined);
    },
    active: Ref.get(state),
    woken: Queue.take(woken),
    forget: Effect.asVoid(Queue.clear(woken)),
  };
};
export type Foreground = ReturnType<typeof makeForeground>;

export const reconnect = <F>(
  attempt: Attempt<F>,
  foreground: Foreground,
  publish: (shown: Shown<F>) => void,
) =>
  Effect.gen(function* () {
    let lost = false;
    let downSince: number | undefined;
    let waits = 0;
    for (;;) {
      while (!(yield* foreground.active)) {
        yield* foreground.woken;
        waits = 0;
      }
      yield* foreground.forget;
      downSince ??= yield* Clock.currentTimeMillis;
      const since = downSince;
      const down = yield* Effect.scoped(
        Effect.gen(function* () {
          // An attempt begun before the app went to the background may take seconds to time out.
          const attempted = yield* Effect.raceFirst(
            attempt,
            Effect.as(foreground.woken, undefined),
          );
          if (attempted === undefined) return undefined;
          if (attempted._tag === "Unreachable") {
            const now = yield* Clock.currentTimeMillis;
            return { failure: attempted.failure, downFor: Duration.millis(now - since), lost };
          }
          waits = 0;
          publish({ _tag: "Connected" });
          const failure = yield* attempted.lost;
          lost = true;
          downSince = yield* Clock.currentTimeMillis;
          return { failure, downFor: Duration.zero, lost };
        }),
      );
      if (down === undefined) {
        waits = 0;
        continue;
      }
      publish({ _tag: "Down", down });
      const woke = yield* Effect.raceFirst(
        Effect.as(Effect.sleep(retryAfter(waits)), false),
        Effect.as(foreground.woken, true),
      );
      waits = woke ? 0 : waits + 1;
    }
  });

const starting: Shown<never> = { _tag: "Starting" };

// Whether the app is in front, and each change of it as the platform reports it. The loop hears
// each change itself: React may batch a trip to the background and back into no change at all.
export interface InFront {
  readonly active: () => boolean;
  readonly onChange: (hear: (active: boolean) => void) => () => void;
}

export const alwaysInFront: InFront = { active: () => true, onChange: () => () => undefined };

// A new attempt starts over from Starting.
export const useConnection = <F>(attempt: Attempt<F>, inFront: InFront): Shown<F> => {
  const foreground = useMemo(() => makeForeground(inFront.active()), [attempt]);
  const [state, setState] = useState<{ readonly attempt: Attempt<F>; readonly shown: Shown<F> }>({
    attempt,
    shown: starting,
  });
  useEffect(() => {
    foreground.set(inFront.active());
    return inFront.onChange(foreground.set);
  }, [foreground, inFront]);
  useEffect(() => {
    const fiber = Effect.runFork(
      reconnect(attempt, foreground, (shown) => setState({ attempt, shown })),
    );
    return () => {
      Effect.runFork(Fiber.interrupt(fiber));
    };
  }, [attempt, foreground]);
  return state.attempt === attempt ? state.shown : starting;
};

export const connected = "Connected to pico.";

// What the shell says while it has no connection: before the first, or after it lost one.
export const attemptingToConnect = (problem: string) => `${problem}. Attempting to connect...`;
export const attemptingToReconnect = (problem: string) => `${problem}. Attempting to reconnect...`;
