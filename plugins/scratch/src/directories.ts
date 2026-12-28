import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as RcMap from "effect/RcMap";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import { SessionId } from "@usepico/transcript/api";
import { newUlid } from "@usepico/ulid";
import { removeTree } from "./remove-tree.ts";
import { standingOf } from "./standing.ts";

const isSession = Schema.is(SessionId);

const movedName = /^(.+)\.removing-[0-7][0-9A-HJKMNP-TV-Z]{25}$/u;

const ownEntry = (name: string) => {
  const session = movedName.exec(name)?.[1] ?? name;
  return isSession(session) ? [{ session, name, movedAway: session !== name }] : [];
};

const orNextSweep = <E, R>(effect: Effect.Effect<void, E, R>) =>
  Effect.catchCause(effect, (cause) =>
    Effect.logWarning(
      "pico/scratch could not clean up scratch directories; it tries again in an hour",
      cause,
    ),
  );

export const scratchDirectories = (data: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const naming = yield* RcMap.make({ lookup: () => Semaphore.make(1) });
    const alone = <A, E, R>(session: SessionId, effect: Effect.Effect<A, E, R>) =>
      Effect.scoped(Effect.flatMap(RcMap.get(naming, session), (lock) => lock.withPermit(effect)));
    const removal = yield* Semaphore.make(1);
    const directoryOf = (session: SessionId) => `${data}/${session}`;
    const ownEntries = fs.readDirectory(data).pipe(
      Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed([])),
      Effect.map((names) => names.flatMap(ownEntry)),
    );
    // The name the directory has now, or undefined when there was none.
    const moveAway = (session: SessionId) =>
      Effect.flatMap(newUlid, (id) =>
        Effect.as(
          fs.rename(directoryOf(session), `${directoryOf(session)}.removing-${id}`),
          `${session}.removing-${id}`,
        ),
      ).pipe(Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(undefined)));
    // An interrupt does not stop fs.rm, and of two on one tree one fails with EPERM or answers too early.
    const removeMoved = (name: string) =>
      Effect.flatMap(
        Effect.forkDetach(removal.withPermit(removeTree(fs, `${data}/${name}`))),
        Fiber.join,
      );
    // Under the session's lock, so that a request cannot make the directory between the two looks. The
    // transcript is not under it: an unarchive may land after the first look, and the second look puts
    // the directory back.
    const claim = (session: SessionId, days: number) =>
      alone(
        session,
        Effect.gen(function* () {
          const archivedLongEnough = Effect.gen(function* () {
            const now = yield* Clock.currentTimeMillis;
            const standing = yield* standingOf(session);
            return (
              standing._tag === "Archived" &&
              now - standing.since >= Duration.toMillis(Duration.days(days))
            );
          });
          if (!(yield* archivedLongEnough)) return undefined;
          const name = yield* moveAway(session);
          if (name === undefined) return undefined;
          // A look that fails is no reason to delete.
          const confirmed = yield* Effect.result(archivedLongEnough);
          if (confirmed._tag === "Success" && confirmed.success) return name;
          yield* fs.rename(`${data}/${name}`, directoryOf(session));
          return confirmed._tag === "Failure" ? yield* Effect.fail(confirmed.failure) : undefined;
        }),
      );
    return {
      prune: (days: number) =>
        Effect.gen(function* () {
          let deleted = 0;
          let failed = 0;
          for (const { session, movedAway } of yield* ownEntries) {
            if (movedAway) continue;
            const outcome = yield* claim(session, days).pipe(
              Effect.flatMap((name) =>
                name === undefined ? Effect.succeed(false) : Effect.as(removeMoved(name), true),
              ),
              Effect.result,
            );
            if (outcome._tag === "Failure") {
              failed++;
              yield* Effect.logWarning(
                "pico/scratch could not delete a scratch directory",
                outcome.failure,
              ).pipe(Effect.annotateLogs({ session }));
            } else if (outcome.success) deleted++;
          }
          return { deleted, failed };
        }),
      make: (session: SessionId) =>
        Effect.as(
          alone(session, fs.makeDirectory(directoryOf(session), { recursive: true })),
          directoryOf(session),
        ),
      remove: (session: SessionId) =>
        Effect.gen(function* () {
          yield* alone(session, Effect.asVoid(moveAway(session)));
          for (const entry of yield* ownEntries)
            if (entry.session === session) yield* removeMoved(entry.name);
        }),
      sweep: orNextSweep(
        Effect.gen(function* () {
          for (const { session, movedAway } of yield* ownEntries)
            if (!movedAway)
              yield* orNextSweep(
                alone(
                  session,
                  Effect.flatMap(standingOf(session), ({ _tag }) =>
                    _tag === "Gone" ? Effect.asVoid(moveAway(session)) : Effect.void,
                  ),
                ),
              ).pipe(Effect.annotateLogs({ session }));
          for (const entry of yield* ownEntries)
            if (entry.movedAway)
              // A prune that holds the session's lock may still put the directory back.
              yield* orNextSweep(
                Effect.andThen(alone(entry.session, Effect.void), removeMoved(entry.name)),
              ).pipe(
                Effect.annotateLogs({ session: entry.session }),
              );
        }),
      ),
    };
  }).pipe(Effect.provide(BunFileSystem.layer));
