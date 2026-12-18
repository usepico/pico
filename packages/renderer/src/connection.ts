import { useEffect, useMemo, useState } from "react";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import type * as Scope from "effect/Scope";
import type { Call, Outcome } from "@usepico/ui-api";
import type { ClientStore } from "./client-store.ts";
import { type Client, disconnected, type Subscriber } from "./context.ts";

// lost completes with the failure once the connection is gone. F is how the shell describes a
// failure.
export type Attempted<F> =
  | {
      readonly _tag: "Connected";
      readonly roots: ReadonlyArray<Call>;
      readonly client: Client;
      readonly lost: Effect.Effect<F>;
    }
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

// What the shell shows: the roots of the last connection, which stay while it is down, and why
// it is down. Before the first connection, the roots are those this device kept from its last.
export interface Shown<F> {
  readonly roots: ReadonlyArray<Call> | undefined;
  readonly down: Down<F> | undefined;
}

const firstRetry = Duration.millis(250);
const lastRetry = Duration.seconds(5);

// How long to wait before the next attempt, after the given number of waits since the last
// connection, or since the app last became active.
const retryAfter = (waits: number): Duration.Duration =>
  Duration.min(Duration.times(firstRetry, 2 ** waits), lastRetry);

const notConnected: Outcome = {
  _tag: "Failure",
  error: { code: disconnected, message: "not connected to pico/server" },
};

interface Watch {
  readonly call: Call;
  readonly subscriber: Subscriber;
  stop: (() => void) | undefined;
}

// One client for the renderer while connections come and go. Each connection subscribes again to
// what the renderer still watches, and calls made while none is up fail at once.
export const makeRelay = (sha256: Client["sha256"]) => {
  let current: Client | undefined;
  const watches = new Set<Watch>();
  let count = 0;
  let wake = () => {};
  const nextUp = () =>
    new Promise<void>((resolve) => {
      wake = resolve;
    });
  let next = nextUp();
  const client: Client = {
    call: (call) => (current === undefined ? Promise.resolve(notConnected) : current.call(call)),
    subscribe: (call, subscriber) => {
      const watch: Watch = { call, subscriber, stop: current?.subscribe(call, subscriber) };
      watches.add(watch);
      return () => {
        watches.delete(watch);
        watch.stop?.();
      };
    },
    sha256,
    connections: {
      count: () => count,
      after: (over) => (over < count ? Promise.resolve() : next),
    },
  };
  return {
    client,
    up: (connected: Client) => {
      current = connected;
      count += 1;
      wake();
      next = nextUp();
      for (const watch of watches) {
        watch.subscriber.restart();
        watch.stop = connected.subscribe(watch.call, watch.subscriber);
      }
    },
    down: () => {
      current = undefined;
      for (const watch of watches) {
        watch.stop?.();
        watch.stop = undefined;
      }
    },
  };
};
export type Relay = ReturnType<typeof makeRelay>;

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
  relay: Relay,
  foreground: Foreground,
  keep: (roots: ReadonlyArray<Call>) => void,
  publish: (shown: Shown<F>) => void,
) =>
  Effect.gen(function* () {
    let roots: ReadonlyArray<Call> | undefined;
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
          roots = attempted.roots;
          waits = 0;
          keep(roots);
          relay.up(attempted.client);
          publish({ roots, down: undefined });
          const failure = yield* attempted.lost;
          relay.down();
          lost = true;
          downSince = yield* Clock.currentTimeMillis;
          return { failure, downFor: Duration.zero, lost };
        }),
      );
      if (down === undefined) {
        waits = 0;
        continue;
      }
      publish({ roots, down });
      const woke = yield* Effect.raceFirst(
        Effect.as(Effect.sleep(retryAfter(waits)), false),
        Effect.as(foreground.woken, true),
      );
      waits = woke ? 0 : waits + 1;
    }
  });

const initial: Shown<never> = { roots: undefined, down: undefined };

// Whether the app is in front, and each change of it as the platform reports it. The loop hears
// each change itself: React may batch a trip to the background and back into no change at all.
export interface InFront {
  readonly active: () => boolean;
  readonly onChange: (hear: (active: boolean) => void) => () => void;
}

export const alwaysInFront: InFront = { active: () => true, onChange: () => () => undefined };

type KeptRoots = Pick<ClientStore, "roots" | "keepRoots">;

// A new attempt starts over with a new client. Until the store has read the roots it kept, the
// shell hears of no failure, so it shows no notice the kept roots would replace.
export const useConnection = <F>(
  attempt: Attempt<F>,
  sha256: Client["sha256"],
  inFront: InFront,
  store: KeptRoots,
): { readonly client: Client; readonly shown: Shown<F> } => {
  const relay = useMemo(() => makeRelay(sha256), [attempt, sha256]);
  const foreground = useMemo(() => makeForeground(inFront.active()), [relay]);
  const [state, setState] = useState<{ readonly relay: Relay; readonly shown: Shown<F> }>({
    relay,
    shown: initial,
  });
  const [kept, setKept] = useState<{
    readonly store: KeptRoots;
    readonly roots: ReadonlyArray<Call> | undefined;
  }>();
  useEffect(() => {
    let live = true;
    void store.roots().then((roots) => {
      if (live) setKept((now) => (now?.store === store ? now : { store, roots }));
    });
    return () => {
      live = false;
    };
  }, [store]);
  useEffect(() => {
    foreground.set(inFront.active());
    return inFront.onChange(foreground.set);
  }, [foreground, inFront]);
  useEffect(() => {
    const fiber = Effect.runFork(
      reconnect(attempt, relay, foreground, store.keepRoots, (shown) => {
        setState({ relay, shown });
        if (shown.roots !== undefined) setKept({ store, roots: shown.roots });
      }),
    );
    return () => {
      relay.down();
      Effect.runFork(Fiber.interrupt(fiber));
    };
  }, [attempt, relay, foreground, store]);
  const shown = state.relay === relay ? state.shown : initial;
  if (shown.roots !== undefined) return { client: relay.client, shown };
  if (kept?.store !== store) return { client: relay.client, shown: initial };
  return { client: relay.client, shown: { roots: kept.roots, down: shown.down } };
};

// What the shell says while it has no connection: before the first, or after it lost one.
export const attemptingToConnect = (problem: string) => `${problem}. Attempting to connect...`;
export const attemptingToReconnect = (problem: string) => `${problem}. Attempting to reconnect...`;
