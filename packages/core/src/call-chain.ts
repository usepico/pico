import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import { type ActionName, CallId, type Caller, type Outcome } from "@pico/plugin-api";

export const depthLimit = 16;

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

export const callIds = (): NextCall => {
  let last = 0;
  return (by) =>
    Effect.gen(function* () {
      const parent = live(yield* CallChain);
      const ended = yield* Deferred.make<void>();
      return parent === undefined
        ? { id: CallId.make(`p${++last}`), root: by, depth: 1, parent, ended, children: 0 }
        : {
            id: CallId.make(`${parent.id}/${++parent.children}`),
            root: parent.root,
            depth: parent.depth + 1,
            parent,
            ended,
            children: 0,
          };
    });
};

export const linked = (
  link: Link,
  action: ActionName,
  call: Effect.Effect<Outcome>,
): Effect.Effect<Outcome> => {
  const { parent } = link;
  // raceFirst starts its effects in order, and a call can end its parent synchronously, so the
  // watcher must wait on the parent before the call starts.
  const bounded =
    parent === undefined
      ? call
      : Effect.raceFirst(
          Effect.as(Deferred.await(parent.ended), {
            _tag: "Failure",
            code: "interrupted",
            message: `${action} ended with its parent call ${parent.id}`,
          } satisfies Outcome),
          call,
        );
  return Effect.ensuring(bounded, Deferred.succeed(link.ended, undefined));
};
