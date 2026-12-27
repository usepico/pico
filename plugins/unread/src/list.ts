import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as PubSub from "effect/PubSub";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";
import { Actions } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import type { Seq, SessionId } from "@usepico/transcript/api";
import { markOf } from "./mark.ts";

const everySecond = Schedule.spaced("1 second");

type States = typeof LoopApi.actions.states.output.Type;

// Follows pico/loop/states and every change of a position, and sends the sessions that have a mark
// when that list changes. The subscription to the changes comes before the first state is read, and the
// positions are read when a list is made, so a position that changes meanwhile is in the next list. A
// states stream that fails or ends ends the round, and the next one starts a second later.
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
            const held = positions.get(state.session);
            const readThrough = held !== undefined && held > origin ? held : origin;
            const mark = markOf(state, readThrough);
            return mark === null ? [] : [{ session: state.session, mark, readThrough }];
          }),
        ),
      );
    }),
  ).pipe(Stream.tapError((error) => Effect.logError("pico/unread lost pico/loop/states", error)));
  return Stream.share(
    Stream.changesWith(
      Stream.retry(Stream.repeat(round, everySecond), everySecond),
      (a, b) => JSON.stringify(a) === JSON.stringify(b),
    ),
    { capacity: 1, strategy: "sliding", replay: 1, idleTimeToLive: Duration.infinity },
  );
};
