import * as Effect from "effect/Effect";
import * as PubSub from "effect/PubSub";
import * as Semaphore from "effect/Semaphore";
import type { SessionId } from "@usepico/transcript/api";
import type { DraftImageId, Move } from "@usepico/ui/client";
import type { deviceDrafts, Held } from "./device-drafts.ts";
import type { Unread } from "./left-behind.ts";

interface Parts {
  readonly table: Effect.Success<ReturnType<typeof deviceDrafts>>;
  readonly held: Map<SessionId, Held>;
  readonly unwritten: Map<SessionId, Held>;
  readonly files: Map<DraftImageId, Unread>;
  readonly moving: Map<
    SessionId,
    { readonly to: SessionId; readonly earlier: ReadonlyArray<SessionId> }
  >;
  readonly moves: PubSub.PubSub<Move>;
  readonly resolve: (session: SessionId) => SessionId;
  readonly written: Effect.Effect<void>;
  readonly queued: <A, E>(write: Effect.Effect<A, E>) => Effect.Effect<A, E>;
  readonly show: Effect.Effect<unknown>;
  // Has the write queue look at what is unwritten.
  readonly wake: () => void;
}

// The database changes first, in one statement that also moves the images, and the draft in memory
// in the same task of the write queue, so that no write of the old id runs between the two. A move the
// device could not store leaves the draft where it was.
export const makeMove = ({
  table,
  held,
  unwritten,
  files,
  moving,
  moves,
  resolve,
  written,
  queued,
  show,
  wake,
}: Parts) =>
  Effect.map(
    Semaphore.make(1),
    (mover) => (from: SessionId, to: SessionId) =>
      mover.withPermits(1)(
        Effect.gen(function* () {
          if (held.get(from)?.discarded !== false) return resolve(from);
          yield* written;
          const before = held.get(from);
          if (before === undefined) return from;
          const earlier = [...(before.draft.earlier ?? []), from];
          const switchTo = () => {
            const latest = held.get(from)?.draft ?? before.draft;
            const moved = { draft: { ...latest, session: to, earlier }, discarded: false };
            held.delete(from);
            held.set(to, moved);
            unwritten.delete(from);
            unwritten.set(to, moved);
            for (const [id, image] of files)
              if (image.session === from) files.set(id, { ...image, session: to });
            wake();
            PubSub.publishUnsafe(moves, { from, to });
          };
          moving.set(from, { to, earlier });
          const stored = yield* queued(
            table.move(from, { ...before.draft, session: to, earlier }).pipe(
              Effect.map((rows) => rows.length === 1),
              Effect.catchCause((cause) =>
                Effect.as(Effect.logWarning("a draft could not be moved", cause), false),
              ),
              Effect.tap((done) => (done ? Effect.sync(switchTo) : Effect.void)),
              Effect.ensuring(Effect.sync(() => void moving.delete(from))),
            ),
          );
          if (!stored) return from;
          yield* show;
          return to;
        }),
      ),
  );
