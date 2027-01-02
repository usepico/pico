import * as Effect from "effect/Effect";
import * as PubSub from "effect/PubSub";
import * as Semaphore from "effect/Semaphore";
import type { SessionId } from "@usepico/transcript/api";
import type { Draft, Move } from "@usepico/ui/client";
import type { deviceDrafts, DraftId, Held } from "./device-drafts.ts";

interface Parts {
  readonly table: Effect.Success<ReturnType<typeof deviceDrafts>>;
  readonly held: ReadonlyMap<DraftId, Held>;
  readonly moves: PubSub.PubSub<Move>;
  readonly idOf: (session: SessionId) => DraftId;
  readonly resolve: (session: SessionId) => SessionId;
  readonly queued: <A, E>(write: Effect.Effect<A, E>) => Effect.Effect<A, E>;
  // Shows the draft of an id as it is given, and stores it.
  readonly hold: (each: Held) => Effect.Effect<unknown>;
}

const movedTo = (to: SessionId, draft: Draft): Draft => ({
  ...draft,
  session: to,
  earlier: [...(draft.earlier ?? []), draft.session],
});

// The row takes the new session first, so that a draft the device cannot store stays where it was. What
// the draft became meanwhile, a discarded one too, then moves in the same task of the write queue, so that
// no write puts the old session back.
export const makeMove = ({ table, held, moves, idOf, resolve, queued, hold }: Parts) =>
  Effect.map(Semaphore.make(1), (mover) => (from: SessionId, to: SessionId) => {
    const moved = Effect.sync((): Held | undefined => {
      const now = held.get(idOf(from));
      return now && { ...now, draft: movedTo(to, now.draft) };
    });
    return Effect.gen(function* () {
      const before = held.get(idOf(from));
      if (before === undefined || before.discarded || before.draft.session !== from)
        return resolve(from);
      return yield* queued(
        Effect.gen(function* () {
          const next = yield* moved;
          if (next !== undefined) yield* table.save(next);
          const latest = yield* moved;
          if (latest === undefined) {
            yield* table.forget([to]);
            return from;
          }
          yield* hold(latest);
          yield* PubSub.publish(moves, { from, to });
          return to;
        }).pipe(
          Effect.catchCause((cause) =>
            Effect.as(Effect.logWarning("a draft could not be moved", cause), from),
          ),
        ),
      );
    }).pipe(mover.withPermits(1));
  });
