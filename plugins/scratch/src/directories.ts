import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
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
const claimedName = /^(.+)\.claimed$/u;

// "moved" is decided for deletion. "claimed" is a claim that has not decided, and `alone` undoes it.
const ownEntry = (name: string) => {
  const moved = movedName.exec(name)?.[1];
  const claimed = claimedName.exec(name)?.[1];
  const session = moved ?? claimed ?? name;
  return isSession(session) ? [{ session, name, movedAway: moved !== undefined }] : [];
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
    const directoryOf = (session: SessionId) => `${data}/${session}`;
    const claimedOf = (session: SessionId) => `${directoryOf(session)}.claimed`;
    // A claim that stopped before it decided (an interrupt, a timeout, a defect or a crash) left the
    // directory under its claimed name. Whoever holds the lock next puts it back before anything else.
    const unclaim = (session: SessionId) =>
      fs
        .rename(claimedOf(session), directoryOf(session))
        .pipe(Effect.catchReason("PlatformError", "NotFound", () => Effect.void));
    const alone = <A, E, R>(session: SessionId, effect: Effect.Effect<A, E, R>) =>
      Effect.scoped(
        Effect.flatMap(RcMap.get(naming, session), (lock) =>
          lock.withPermit(Effect.andThen(unclaim(session), effect)),
        ),
      );
    const removal = yield* Semaphore.make(1);
    const ownEntries = fs.readDirectory(data).pipe(
      Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed([])),
      Effect.map((names) => names.flatMap(ownEntry)),
    );
    const undecidedSessions = Effect.map(ownEntries, (entries) => [
      ...new Set(entries.filter(({ movedAway }) => !movedAway).map(({ session }) => session)),
    ]);
    const removingName = Effect.map(newUlid, (id) => `.removing-${id}`);
    const moveAway = (session: SessionId) =>
      Effect.flatMap(removingName, (suffix) =>
        Effect.as(
          fs.rename(directoryOf(session), `${directoryOf(session)}${suffix}`),
          `${session}${suffix}`,
        ),
      ).pipe(Effect.catchReason("PlatformError", "NotFound", () => Effect.undefined));
    // An interrupt does not stop fs.rm, and of two on one tree one fails with EPERM or answers too early.
    const removeMoved = (name: string) =>
      Effect.flatMap(
        Effect.forkDetach(removal.withPermit(removeTree(fs, `${data}/${name}`))),
        Fiber.join,
      );
    // Under the session's lock, so that a request cannot make the directory between the two looks. The
    // transcript is not under it: an unarchive may land after the first look. The directory waits under
    // its claimed name until the second look has decided, so that nothing mistakes it for a decided one.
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
          const claimed = yield* fs.rename(directoryOf(session), claimedOf(session)).pipe(
            Effect.as(true),
            Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(false)),
          );
          if (!claimed) return undefined;
          const second = yield* Effect.exit(archivedLongEnough);
          if (Exit.isSuccess(second) && second.value) {
            const suffix = yield* removingName;
            yield* fs.rename(claimedOf(session), `${directoryOf(session)}${suffix}`);
            return `${session}${suffix}`;
          }
          yield* unclaim(session);
          return Exit.isFailure(second) ? yield* Effect.failCause(second.cause) : undefined;
        }),
      );
    return {
      prune: (days: number) =>
        Effect.gen(function* () {
          let deleted = 0;
          let failed = 0;
          for (const session of yield* undecidedSessions) {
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
            if (entry.session === session && entry.movedAway) yield* removeMoved(entry.name);
        }),
      sweep: orNextSweep(
        Effect.gen(function* () {
          for (const session of yield* undecidedSessions)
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
              yield* orNextSweep(removeMoved(entry.name)).pipe(
                Effect.annotateLogs({ session: entry.session }),
              );
        }),
      ),
    };
  }).pipe(Effect.provide(BunFileSystem.layer));
