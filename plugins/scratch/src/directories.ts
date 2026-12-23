import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import { SessionId } from "@usepico/transcript/api";
import { newUlid } from "@usepico/ulid";
import { removeTree } from "./remove-tree.ts";
import { isOver } from "./session-over.ts";

const isSession = Schema.is(SessionId);

const removing = ".removing-";

const ownEntry = ({ name, type }: FileSystem.DirectoryEntry) => {
  const [session, id] = name.split(removing);
  return isSession(session) ? [{ session, name, type, movedAway: id !== undefined }] : [];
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
    const naming = yield* Semaphore.make(1);
    // Two recursive removes of one tree at a time fail with EPERM on macOS.
    const removal = yield* Semaphore.make(1);
    const directoryOf = (session: SessionId) => `${data}/${session}`;
    const ownEntries = fs.readDirectoryEntries(data).pipe(
      Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed([])),
      Effect.map((entries) => entries.flatMap(ownEntry)),
    );
    const moveAway = (session: SessionId) =>
      Effect.flatMap(newUlid, (id) =>
        fs.rename(directoryOf(session), `${directoryOf(session)}${removing}${id}`),
      ).pipe(Effect.catchReason("PlatformError", "NotFound", () => Effect.void));
    const removeMoved = ({ name, type }: FileSystem.DirectoryEntry) =>
      removal.withPermit(removeTree(fs, `${data}/${name}`, type));
    return {
      make: (session: SessionId) =>
        Effect.as(
          naming.withPermit(fs.makeDirectory(directoryOf(session), { recursive: true })),
          directoryOf(session),
        ),
      remove: (session: SessionId) =>
        Effect.gen(function* () {
          yield* naming.withPermit(moveAway(session));
          for (const entry of yield* ownEntries)
            if (entry.session === session) yield* removeMoved(entry);
        }),
      sweep: orNextSweep(
        Effect.gen(function* () {
          for (const { session, movedAway } of yield* ownEntries)
            if (!movedAway)
              yield* orNextSweep(
                naming.withPermit(
                  Effect.flatMap(isOver(session), (over) =>
                    over ? moveAway(session) : Effect.void,
                  ),
                ),
              ).pipe(Effect.annotateLogs({ session }));
          for (const entry of yield* ownEntries)
            if (entry.movedAway)
              yield* orNextSweep(removeMoved(entry)).pipe(
                Effect.annotateLogs({ session: entry.session }),
              );
        }),
      ),
    };
  }).pipe(Effect.provide(BunFileSystem.layer));
