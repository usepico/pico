import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Result from "effect/Result";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { type Entry, Seq, type SessionId } from "@usepico/transcript/api";
import { EntriesLoading } from "@usepico/ui/client";
import type { DeviceEntries, HeldId, TableFailed } from "./device-entries.ts";

export type Change = Data.TaggedEnum<{
  Added: { readonly entries: ReadonlyArray<Entry> };
  Filled: { readonly entries: ReadonlyArray<Entry> };
  Failed: { readonly message: string };
  Deleted: {};
}>;
export const Change = Data.taggedEnum<Change>();

type State = Data.TaggedEnum<{
  // id is null until the first array of the outline is stored.
  Disk: { readonly id: HeldId | null; readonly last: Seq };
  // The database failed. entries is null while nothing is known of the session.
  Memory: { readonly entries: ReadonlyArray<Entry> | null };
  Deleted: {};
}>;
const State = Data.taggedEnum<State>();

export type Turn = <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;

const none = Seq.make(0);

export const notHeld = EntriesLoading.Failed({
  message: "the session no longer holds these entries",
});

// The first entries of an outline that started over may be ones held already, maybe in full.
export const withEntries = (
  held: ReadonlyArray<Entry>,
  entries: ReadonlyArray<Entry>,
): ReadonlyArray<Entry> => {
  const last = held.at(-1)?.seq ?? none;
  const fresh = entries.filter(({ seq }) => seq > last);
  return fresh.length === 0 ? held : [...held, ...fresh];
};

export const withDetails = (
  held: ReadonlyArray<Entry>,
  details: ReadonlyArray<Entry>,
): ReadonlyArray<Entry> => {
  const full = new Map(details.map((entry) => [entry.seq, entry]));
  return held.map((entry) => full.get(entry.seq) ?? entry);
};

// One session while something reads it: what of it is stored, and each change to it. Each call
// takes turn around its database work, its new state and the change it publishes, so a reader that
// takes a turn to subscribe and read misses no change. A database that fails is not written again for
// as long as the session stays open: with one array missing, the next would leave a hole.
export const openLiveCopy = (session: SessionId, table: DeviceEntries, turn: Turn) =>
  Effect.gen(function* () {
    const changes = yield* PubSub.unbounded<Change>();
    const restarts = yield* SubscriptionRef.make(0);
    let problem: string | null = null;

    const inMemory = (error: TableFailed, entries: ReadonlyArray<Entry> | null) =>
      Effect.as(
        Effect.logWarning(
          `this device cannot store session ${session}; what is new in it stays in memory`,
          error,
        ),
        State.Memory({ entries }),
      );

    let state: State = yield* table.find(session).pipe(
      Effect.map((row) => State.Disk(row ?? { id: null, last: none })),
      Effect.catch((error) => inMemory(error, null)),
    );

    const leaveDisk = (id: HeldId | null, error: TableFailed) =>
      Effect.gen(function* () {
        const entries = id === null ? null : yield* Effect.orElseSucceed(table.all(id), () => null);
        state = yield* inMemory(error, entries);
        yield* SubscriptionRef.update(restarts, (count) => count + 1);
      });

    const newest = () => {
      switch (state._tag) {
        case "Disk":
          return state.id === null ? null : state.last;
        case "Memory":
          return state.entries === null ? null : (state.entries.at(-1)?.seq ?? none);
        case "Deleted":
          return null;
      }
    };

    const filled = (
      entries: ReadonlyArray<Entry>,
    ): Effect.Effect<Option.Option<EntriesLoading | null>> =>
      Effect.gen(function* () {
        if (state._tag === "Deleted") return Option.some(notHeld);
        const held = newest();
        if (held === null || entries.some(({ seq }) => seq > held))
          return problem === null
            ? Option.none()
            : Option.some(EntriesLoading.Failed({ message: problem }));
        if (state._tag === "Memory")
          state = State.Memory({ entries: withDetails(state.entries ?? [], entries) });
        else if (state.id !== null) {
          const { id } = state;
          const stored = yield* Effect.result(table.fill(id, entries));
          if (Result.isFailure(stored)) {
            yield* leaveDisk(id, stored.failure);
            return yield* filled(entries);
          }
        }
        yield* PubSub.publish(changes, Change.Filled({ entries }));
        return Option.some(null);
      });

    // Arrays of an outline that was started over may still be on their way. They come after the one
    // that was not stored, so they would leave a hole.
    const fromOutline = <E, R>(restart: number, effect: Effect.Effect<void, E, R>) =>
      turn(
        Effect.suspend(() =>
          restart === SubscriptionRef.getUnsafe(restarts) ? effect : Effect.void,
        ),
      );

    return {
      session,
      // Changes each time the outline has to start again after the newest entry held.
      restarts: SubscriptionRef.changes(restarts),
      // The seq an outline that starts now goes on after. What an earlier one failed with is over.
      start: Effect.sync(() => {
        problem = null;
        return newest() ?? none;
      }),
      add: (restart: number, entries: ReadonlyArray<Entry>) =>
        fromOutline(
          restart,
          Effect.gen(function* () {
            if (state._tag === "Deleted") return;
            if (state._tag === "Disk") {
              const { id, last } = state;
              const stored = yield* Effect.result(
                id === null
                  ? table.hold(session, entries)
                  : Effect.as(table.append(id, entries), id),
              );
              // The outline sends this array again.
              if (Result.isFailure(stored)) return yield* leaveDisk(id, stored.failure);
              state = State.Disk({ id: stored.success, last: entries.at(-1)?.seq ?? last });
            } else state = State.Memory({ entries: withEntries(state.entries ?? [], entries) });
            yield* PubSub.publish(changes, Change.Added({ entries }));
          }),
        ),
      fill: (entries: ReadonlyArray<Entry>) =>
        Effect.gen(function* () {
          const later = yield* PubSub.subscribe(changes);
          let answer = yield* turn(filled(entries));
          while (Option.isNone(answer)) {
            yield* PubSub.take(later);
            answer = yield* turn(filled(entries));
          }
          return answer.value;
        }).pipe(Effect.scoped),
      fail: (restart: number, message: string) =>
        fromOutline(
          restart,
          Effect.suspend(() => {
            problem = message;
            return PubSub.publish(changes, Change.Failed({ message }));
          }),
        ),
      // For a caller that has the turn, as it deletes the rows in the same one.
      deleted: Effect.suspend(() => {
        state = State.Deleted();
        return PubSub.publish(changes, Change.Deleted());
      }),
      // What is held now, null for nothing, and every change after it.
      read: <A>(
        stored: (id: HeldId) => Effect.Effect<A, TableFailed>,
        kept: (entries: ReadonlyArray<Entry>) => A,
      ) =>
        turn(
          Effect.gen(function* () {
            const later = Stream.fromSubscription(yield* PubSub.subscribe(changes));
            if (state._tag === "Deleted")
              return { held: null, changes: Stream.succeed<Change>(Change.Deleted()) };
            if (state._tag === "Disk" && state.id !== null) {
              const { id } = state;
              const read = yield* Effect.result(stored(id));
              if (Result.isSuccess(read)) return { held: read.success, changes: later };
              yield* leaveDisk(id, read.failure);
            }
            if (state._tag === "Memory" && state.entries !== null)
              return { held: kept(state.entries), changes: later };
            return {
              held: null,
              changes:
                problem === null
                  ? later
                  : Stream.concat(Stream.succeed(Change.Failed({ message: problem })), later),
            };
          }),
        ),
    };
  });

export type LiveCopy = Effect.Success<ReturnType<typeof openLiveCopy>>;
