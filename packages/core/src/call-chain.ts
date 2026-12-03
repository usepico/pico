import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import { type ActionName, CallId, type Caller, type Outcome } from "@pico/plugin-api";

const depthLimit = 16;

export interface Link {
  readonly id: CallId;
  readonly root: Caller;
  readonly depth: number;
  readonly parent: Link | undefined;
  readonly ended: Deferred.Deferred<void>;
  children: number;
}

export const CallChain = Context.Reference<Link | undefined>("@pico/core/CallChain", {
  defaultValue: () => undefined,
});

const live = (link: Link | undefined): Link | undefined =>
  link === undefined || Deferred.isDoneUnsafe(link.ended) ? undefined : link;

export type NextCall = (by: Caller) => Effect.Effect<Link>;

export const childOf = (parent: Link): Effect.Effect<Link> =>
  Effect.map(Deferred.make<void>(), (ended) => ({
    id: CallId.make(`${parent.id}/${++parent.children}`),
    root: parent.root,
    depth: parent.depth + 1,
    parent,
    ended,
    children: 0,
  }));

export const callIds = (): NextCall => {
  let last = 0;
  return (by) =>
    Effect.gen(function* () {
      const parent = live(yield* CallChain);
      if (parent !== undefined) return yield* childOf(parent);
      const ended = yield* Deferred.make<void>();
      return { id: CallId.make(`p${++last}`), root: by, depth: 1, parent, ended, children: 0 };
    });
};

export const rootLink = (id: CallId, by: Caller): Effect.Effect<Link> =>
  Effect.map(Deferred.make<void>(), (ended) => ({
    id,
    root: by,
    depth: 1,
    parent: undefined,
    ended,
    children: 0,
  }));

export const linked = (
  link: Link,
  action: ActionName,
  call: Effect.Effect<Outcome>,
): Effect.Effect<Outcome> => {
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
          Effect.as(Deferred.await(parent.ended), {
            _tag: "Failure",
            code: "interrupted",
            message: `${action} ended with its parent call ${parent.id}`,
          } satisfies Outcome),
          admitted,
        );
  return Effect.ensuring(bounded, Deferred.succeed(link.ended, undefined));
};

// Effect runs a handler's finalizers before those around it, so the handler gets its own fiber.
export const timeLimited =
  (link: Link, timeout: Duration.Input) =>
  <A, E>(handler: Effect.Effect<A, E>): Effect.Effect<Option.Option<A>, E> =>
    Effect.uninterruptibleMask((restore) =>
      Effect.flatMap(Effect.forkChild(handler, { startImmediately: true }), (fiber) => {
        const end = Effect.andThen(Deferred.succeed(link.ended, undefined), Fiber.interrupt(fiber));
        return restore(Effect.timeoutOption(Fiber.join(fiber), timeout)).pipe(
          Effect.onInterrupt(() => end),
          Effect.tap((output) => (Option.isNone(output) ? end : Effect.void)),
        );
      }),
    );
