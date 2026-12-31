import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as RcMap from "effect/RcMap";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { ConversationUiApi } from "@usepico/conversation-ui/api";
import { type Entry, type SessionId, TranscriptApi } from "@usepico/transcript/api";
import {
  Daemon,
  type DaemonFailed,
  type Draft,
  Entries,
  EntriesFailed,
  EntriesLoading,
} from "@usepico/ui/client";
import { Connection } from "../connection.ts";
import { encoded, subscribeEachLink } from "../daemon.ts";
import { DraftStore } from "../drafts/draft-store.ts";
import { deviceEntries } from "./device-entries.ts";
import {
  type Change,
  type LiveCopy,
  notHeld,
  openLiveCopy,
  withDetails,
  withEntries,
} from "./live-copy.ts";

const { details, gone, outline } = ConversationUiApi.actions;
const wasDeleted = TranscriptApi.actions["was-deleted"];

// One connection can report many sessions, and each is asked about in a call of its own.
const askedAtOnce = 64;

const messageOf = (failed: DaemonFailed) =>
  failed._tag === "Failed" ? failed.message : failed.reason;

type Held = ReadonlyArray<Entry> | null;

const heldAfter = (
  held: Held,
  change: Change,
): Effect.Effect<readonly [Held, ReadonlyArray<ReadonlyArray<Entry>>], EntriesFailed> => {
  switch (change._tag) {
    case "Added": {
      const next = withEntries(held ?? [], change.entries);
      return Effect.succeed([next, next === held ? [] : [next]]);
    }
    case "Filled": {
      const next = withDetails(held ?? [], change.entries);
      return Effect.succeed([next, [next]]);
    }
    case "Failed":
      return held === null
        ? Effect.fail(EntriesFailed.Failed({ message: change.message }))
        : Effect.succeed([held, []]);
    case "Deleted":
      return Effect.fail(EntriesFailed.Deleted());
  }
};

const newestAfter = (kind: string, newest: Entry | null, change: Change): Entry | null => {
  switch (change._tag) {
    case "Added":
      return (
        change.entries.findLast(
          (entry) => entry.kind === kind && (newest === null || entry.seq > newest.seq),
        ) ?? newest
      );
    case "Filled":
      return change.entries.find(({ seq }) => seq === newest?.seq) ?? newest;
    case "Failed":
      return newest;
    case "Deleted":
      return null;
  }
};

// Entries over the device database, in the rows of pico, the shell's key prefix. Turns are shared by
// all sessions, not one per session: a deletion then meets each session either open, and tells its
// readers, or not yet looked up in the database.
export const EntriesLive = (pico: string) =>
  Layer.effect(
    Entries,
    Effect.gen(function* () {
      const connection = yield* Connection;
      const daemon = yield* Daemon;
      const drafts = yield* DraftStore;
      const table = yield* deviceEntries(pico);
      const lock = yield* Semaphore.make(1);
      const turn = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
        lock.withPermits(1)(Effect.uninterruptible(effect));

      const open = new Set<LiveCopy>();
      const known = new Set<SessionId>();
      const grown = yield* SubscriptionRef.make(0);
      const learn = (sessions: ReadonlyArray<SessionId>) => {
        const added = sessions.filter((session) => !known.has(session));
        for (const session of added) known.add(session);
        return added.length === 0 ? Effect.void : SubscriptionRef.update(grown, (n) => n + 1);
      };
      // Deleted sessions whose rows the database would not remove.
      const unremoved = new Set<SessionId>();
      const held = table.sessions.pipe(
        Effect.catch((error) =>
          Effect.as(Effect.logWarning("the stored conversations could not be read", error), []),
        ),
        Effect.map((stored) => {
          for (const session of stored) known.add(session);
          return [...known];
        }),
      );

      // gone answers every session pico does not have, also one it does not have yet. Only a session that
      // pico says was deleted is kept as deleted, for it is never a session again.
      const confirmed = (session: SessionId) =>
        daemon.call(wasDeleted, { session }).pipe(
          Effect.map((deleted) => ({ session, deleted })),
          Effect.catch((failed) =>
            failed._tag === "Offline"
              ? Effect.succeed(null)
              : Effect.as(
                  Effect.logWarning(`${wasDeleted.name} failed: ${messageOf(failed)}`),
                  null,
                ),
          ),
        );

      // Whoever is told a session was deleted finds it removed from the device, with its mark when pico
      // confirmed the deletion. A session whose question failed stays known, so the next connection asks again.
      const lost = (sessions: ReadonlyArray<SessionId>) =>
        Effect.gen(function* () {
          const answers = yield* Effect.forEach(sessions, confirmed, { concurrency: askedAtOnce });
          const answered = answers.filter((answer) => answer !== null);
          if (answered.length === 0) return;
          const ids = answered.map(({ session }) => session);
          const marked = answered.filter(({ deleted }) => deleted).map(({ session }) => session);
          yield* turn(
            Effect.gen(function* () {
              yield* Effect.matchEffect(
                Effect.andThen(drafts.forget(ids), table.forget(ids, marked)),
                {
                  onSuccess: () =>
                    Effect.sync(() => {
                      for (const session of ids) known.delete(session);
                    }),
                  // They stay known, so the next connection answers them again.
                  onFailure: (error) => {
                    for (const session of ids) unremoved.add(session);
                    return Effect.logWarning(
                      "deleted sessions could not be removed from this device",
                      error,
                    );
                  },
                },
              );
              for (const copy of open) if (ids.includes(copy.session)) yield* copy.deleted;
            }),
          );
        });

      // A draft without a start is of a session that was in pico, so gone alone decides when it goes.
      const learnDrafts = (all: ReadonlyArray<Draft>) =>
        learn(all.flatMap(({ session, start }) => (start === null ? [session] : [])));
      yield* drafts.all.pipe(Stream.runForEach(learnDrafts), Effect.forkScoped);

      yield* SubscriptionRef.changes(grown).pipe(
        Stream.switchMap(() =>
          subscribeEachLink(
            connection,
            gone,
            Stream.flatMap(Stream.fromEffect(held), (sessions) =>
              sessions.length === 0 ? Stream.empty : Stream.fromEffect(encoded(gone, { sessions })),
            ),
          ),
        ),
        Stream.runForEach(
          Exit.match({
            onSuccess: lost,
            onFailure: (cause) => Effect.logWarning("pico/conversation-ui/gone failed", cause),
          }),
        ),
        Effect.forkScoped,
      );

      const copies = yield* RcMap.make({
        lookup: (session: SessionId) =>
          Effect.gen(function* () {
            const { copy, marked } = yield* Effect.acquireRelease(
              turn(
                Effect.gen(function* () {
                  const copy = yield* openLiveCopy(session, table, turn);
                  open.add(copy);
                  const marked = yield* Effect.orElseSucceed(table.deleted(session), () => false);
                  if (marked || unremoved.has(session)) yield* copy.deleted;
                  return { copy, marked };
                }),
              ),
              ({ copy }) => Effect.sync(() => open.delete(copy)),
            );
            // The device has the answer, so pico need not be asked.
            if (marked) return copy;
            yield* learn([session]);
            const input = Stream.fromEffect(
              Effect.flatMap(copy.start, (after) => encoded(outline, { session, after })),
            );
            yield* copy.restarts.pipe(
              Stream.switchMap((restart) =>
                Stream.map(subscribeEachLink(connection, outline, input), (answer) => ({
                  restart,
                  answer,
                })),
              ),
              Stream.runForEach(({ restart, answer }) =>
                Effect.matchEffect(answer, {
                  onSuccess: (entries) => copy.add(restart, entries),
                  onFailure: (failed) =>
                    Effect.andThen(
                      Effect.logWarning(`${outline.name} failed: ${messageOf(failed)}`),
                      copy.fail(restart, messageOf(failed)),
                    ),
                }),
              ),
              Effect.forkScoped,
            );
            return copy;
          }),
      });

      // pico answers Deleted for a session it does not have yet, and a reader that got that never gets the
      // session, so each waits until the session was started.
      const copyOf = (session: SessionId) =>
        Effect.andThen(
          drafts.started(session),
          Effect.flatMap(drafts.head(session), (head) => RcMap.get(copies, head)),
        );

      return Entries.of({
        of: (session) =>
          Stream.unwrap(
            Effect.gen(function* () {
              const copy = yield* copyOf(session);
              const { held, changes } = yield* copy.read<ReadonlyArray<Entry>>(
                table.all,
                (entries) => entries,
              );
              return Stream.concat(
                held === null ? Stream.empty : Stream.succeed(held),
                Stream.mapAccumEffect(changes, () => held as Held, heldAfter),
              );
            }),
          ),
        latest: (session, kind) =>
          Stream.unwrap(
            Effect.gen(function* () {
              const copy = yield* copyOf(session);
              const { held, changes } = yield* copy.read<Entry | null>(
                (id) => table.latest(id, kind),
                (entries) => entries.findLast((entry) => entry.kind === kind) ?? null,
              );
              return Stream.concat(
                Stream.succeed(held),
                changes.pipe(
                  Stream.takeUntil((change) => change._tag === "Deleted"),
                  Stream.mapAccum(
                    () => held,
                    (newest, change) => {
                      const next = newestAfter(kind, newest, change);
                      return [next, next === newest ? [] : [next]] as const;
                    },
                  ),
                ),
              );
            }),
          ),
        load: (session, seqs) =>
          Stream.unwrap(
            Effect.map(copyOf(session), (copy) => {
              const wanted = Arr.dedupe(seqs);
              const answer = Effect.gen(function* () {
                const entries = yield* daemon.call(details, { session, seqs: wanted });
                return entries.length < wanted.length ? notHeld : yield* copy.fill(entries);
              });
              return connection.links.pipe(
                Stream.switchMap((link): Stream.Stream<EntriesLoading | null> =>
                  link._tag === "Connected"
                    ? Stream.concat(
                        Stream.succeed(EntriesLoading.Loading()),
                        Stream.catch(Stream.fromEffect(answer), (failed) =>
                          failed._tag === "Failed"
                            ? Stream.succeed(EntriesLoading.Failed({ message: failed.message }))
                            : // The connection ended, so its next state follows.
                              Stream.empty,
                        ),
                      )
                    : Stream.succeed(EntriesLoading.Offline()),
                ),
                Stream.takeUntil((loading) => loading === null || loading._tag === "Failed"),
              );
            }),
          ),
      });
    }),
  );
