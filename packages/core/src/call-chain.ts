import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import { CallId, type Caller } from "@pico/plugin-api";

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
