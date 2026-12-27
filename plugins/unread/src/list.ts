import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as PubSub from "effect/PubSub";
import * as Stream from "effect/Stream";
import { Actions } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import type { Seq, SessionId } from "@usepico/transcript/api";
import { markOf } from "./mark.ts";

type States = typeof LoopApi.actions.states.output.Type;

export const readThrough = (held: Seq | undefined, origin: Seq): Seq =>
  held !== undefined && held > origin ? held : origin;

// Follows pico/loop/states and every change of a position, and sends the sessions that have a mark
// when that list changes. The subscription to the changes comes before the first state is read, and the
// positions are read when a list is made, so a position that changes meanwhile is in the next list.
export const sharedLists = (
  positions: ReadonlyMap<SessionId, Seq>,
  origin: Seq,
  changed: PubSub.PubSub<void>,
) => {
  const round = Stream.unwrap(
    Effect.gen(function* () {
      const moves = yield* PubSub.subscribe(changed);
      const states = yield* Actions.subscribe(LoopApi.actions.states, {});
      let latest: States | undefined;
      return Stream.merge(
        Stream.map(states, (list) => {
          latest = list;
        }),
        Stream.map(Stream.fromSubscription(moves), () => undefined),
        { haltStrategy: "either" },
      ).pipe(
        Stream.flatMap(() => (latest === undefined ? Stream.empty : Stream.succeed(latest))),
        Stream.map((list) =>
          list.flatMap((state) => {
            const through = readThrough(positions.get(state.session), origin);
            const mark = markOf(state, through);
            return mark === null ? [] : [{ session: state.session, mark, readThrough: through }];
          }),
        ),
      );
    }),
  );
  return Stream.share(Stream.changes(round), {
    capacity: 1,
    strategy: "sliding",
    replay: 1,
    idleTimeToLive: Duration.infinity,
  });
};
