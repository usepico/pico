import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import type * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import { type ActionName, CallId, type Caller, type Outcome } from "@pico/plugin-api";
import type { Concluding } from "./concluding.ts";

const depthLimit = 16;

export interface Link {
  readonly id: CallId;
  readonly root: Caller;
  readonly depth: number;
  readonly parent: Link | undefined;
  readonly returned: Deferred.Deferred<void>;
  readonly cutOff: Deferred.Deferred<void>;
  readonly fate: Deferred.Deferred<Fate>;
  readonly concluding: Concluding;
  children: number;
}

type Fate = "ended" | "stopped";

type Restore = <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;

export const claim = (link: Link, fate: Fate): Effect.Effect<boolean> =>
  Deferred.succeed(link.fate, fate).pipe(
    Effect.flatMap((won) => (won && fate === "ended" ? link.concluding.begin : Effect.void)),
    Effect.andThen(Deferred.await(link.fate)),
    Effect.map((decided) => decided === fate),
  );

export const CallChain = Context.Reference<Link | undefined>("@pico/core/CallChain", {
  defaultValue: () => undefined,
});

const live = (link: Link | undefined): Link | undefined =>
  link === undefined || Deferred.isDoneUnsafe(link.returned) ? undefined : link;

export type NextCall = (by: Caller) => Effect.Effect<Link>;

const ends = Effect.all({
  returned: Deferred.make<void>(),
  cutOff: Deferred.make<void>(),
  fate: Deferred.make<Fate>(),
});

export const childOf = (parent: Link): Effect.Effect<Link> =>
  Effect.map(ends, (deferreds) => ({
    id: CallId.make(`${parent.id}/${++parent.children}`),
    root: parent.root,
    depth: parent.depth + 1,
    parent,
    ...deferreds,
    concluding: parent.concluding,
    children: 0,
  }));

export const callIds = (concluding: Concluding): NextCall => {
  let last = 0;
  return (by) =>
    Effect.gen(function* () {
      const parent = live(yield* CallChain);
      if (parent !== undefined) return yield* childOf(parent);
      return {
        id: CallId.make(`p${++last}`),
        root: by,
        depth: 1,
        parent,
        ...(yield* ends),
        concluding,
        children: 0,
      };
    });
};

export const rootLink = (id: CallId, by: Caller, concluding: Concluding): Effect.Effect<Link> =>
  Effect.map(ends, (deferreds) => ({
    id,
    root: by,
    depth: 1,
    parent: undefined,
    ...deferreds,
    concluding,
    children: 0,
  }));

export const linked = <E>(
  link: Link,
  action: ActionName,
  call: Effect.Effect<Outcome, E>,
  endsWith: (parent: Link) => Deferred.Deferred<void> = (parent) => parent.returned,
): Effect.Effect<Outcome, E> => {
  const { parent } = link;
  const admitted =
    link.depth > depthLimit
      ? Effect.succeed({
          _tag: "Failure",
          code: "invalid",
          message: `${action} would make the call chain longer than ${depthLimit}`,
        } satisfies Outcome)
      : call;
  // A v4 Deferred wakes its waiters synchronously, so the watcher must start before the call.
  const bounded =
    parent === undefined
      ? admitted
      : Effect.raceFirst(
          Deferred.await(endsWith(parent)).pipe(
            Effect.andThen(claim(link, "stopped")),
            Effect.flatMap((stopped) =>
              stopped
                ? Effect.succeed({
                    _tag: "Failure",
                    code: "interrupted",
                    message: `${action} ended with its parent call ${parent.id}`,
                  } satisfies Outcome)
                : Effect.never,
            ),
          ),
          admitted,
        );
  return Effect.ensuring(bounded, Deferred.succeed(link.returned, undefined));
};

// Effect runs a handler's finalizers before those around it, so the handler gets its own fiber.
export const timeLimited =
  (link: Link, timeout: Duration.Input, restore: Restore) =>
  <A, E>(handler: Effect.Effect<A, E>): Effect.Effect<Option.Option<Exit.Exit<A, E>>> => {
    const cutOff = Deferred.succeed(link.cutOff, undefined);
    return Effect.flatMap(Deferred.make<Exit.Exit<A, E>>(), (end) =>
      Effect.flatMap(
        Effect.forkChild(
          Effect.onExit(handler, (exit) =>
            claim(link, "ended").pipe(
              Effect.andThen(cutOff),
              Effect.andThen(Deferred.succeed(end, exit)),
            ),
          ),
          { startImmediately: true },
        ),
        (fiber) => {
          const unlessStopped = <B>(wait: Effect.Effect<B>, ended: Effect.Effect<B>) =>
            restore(wait).pipe(
              Effect.catchCause((stop) =>
                Effect.flatMap(claim(link, "stopped"), (stopped) =>
                  stopped
                    ? cutOff.pipe(
                        Effect.andThen(Fiber.interrupt(fiber)),
                        Effect.andThen(Effect.failCause(stop)),
                      )
                    : ended,
                ),
              ),
            );
          const exit = Deferred.await(end);
          return unlessStopped(Effect.timeoutOption(exit, timeout), Effect.asSome(exit)).pipe(
            Effect.tap((ended) =>
              Option.isSome(ended)
                ? Fiber.await(fiber)
                : Effect.andThen(cutOff, unlessStopped(Fiber.interrupt(fiber), Effect.void)),
            ),
            Effect.ensuring(Deferred.succeed(link.returned, undefined)),
          );
        },
      ),
    );
  };
