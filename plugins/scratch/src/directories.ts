import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as RcMap from "effect/RcMap";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import { SessionId } from "@usepico/transcript/api";
import { newUlid } from "@usepico/ulid";
import { removeTree } from "./remove-tree.ts";
import { isOver } from "./session-over.ts";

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
    const moveAway = (session: SessionId) =>
      Effect.flatMap(newUlid, (id) =>
        fs.rename(directoryOf(session), `${directoryOf(session)}.removing-${id}`),
      ).pipe(Effect.catchReason("PlatformError", "NotFound", () => Effect.void));
    // An interrupt does not stop fs.rm, and of two on one tree one fails with EPERM or answers too early.
    const removeMoved = (name: string) =>
      Effect.flatMap(
        Effect.forkDetach(removal.withPermit(removeTree(fs, `${data}/${name}`))),
        Fiber.join,
      );
    return {
      make: (session: SessionId) =>
        Effect.as(
          alone(session, fs.makeDirectory(directoryOf(session), { recursive: true })),
          directoryOf(session),
        ),
      remove: (session: SessionId) =>
        Effect.gen(function* () {
          yield* alone(session, moveAway(session));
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
                  Effect.flatMap(isOver(session), (over) =>
                    over ? moveAway(session) : Effect.void,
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
