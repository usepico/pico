import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import { SessionId } from "@usepico/transcript/api";
import { newUlid } from "@usepico/ulid";
import { Refused } from "./refused.ts";

const isSessionId = Schema.is(SessionId);

const sharedAge = Duration.hours(1);

export const makeDownloads = (fs: FileSystem.FileSystem, root: string) =>
  Effect.gen(function* () {
    const shared = `${root}/shared`;
    const writes = yield* Semaphore.make(1);
    // The reads still at work. A delete of their session takes them out, so that none of them makes
    // the folder again after it.
    const reads = new Set<{ readonly folder: string }>();
    const clearShared = Effect.gen(function* () {
      const oldest = (yield* Clock.currentTimeMillis) - Duration.toMillis(sharedAge);
      yield* Effect.forEach(yield* fs.readDirectory(shared), (name) =>
        Effect.gen(function* () {
          const { mtime } = yield* fs.stat(`${shared}/${name}`);
          if (Option.exists(mtime, (written) => written.getTime() < oldest))
            yield* fs.remove(`${shared}/${name}`);
        }).pipe(Effect.ignore),
      );
    }).pipe(Effect.ignore);
    const store = (folder: string, name: string, data: Uint8Array) =>
      Effect.gen(function* () {
        const file = `${folder}/${name}`;
        const partial = `${file}.partial`;
        yield* fs.makeDirectory(folder, { recursive: true });
        yield* fs.writeFile(partial, data);
        yield* fs.rename(partial, file);
        return file;
      });
    return {
      // Writes what `content` makes to a new file of the session, and answers its path.
      keep: <E, R>(
        session: string | undefined,
        content: Effect.Effect<{ readonly ending: string; readonly data: Uint8Array }, E, R>,
      ) =>
        Effect.suspend(() => {
          const reading = { folder: isSessionId(session) ? `${root}/${session}` : shared };
          const { folder } = reading;
          reads.add(reading);
          return Effect.gen(function* () {
            if (folder === shared) yield* clearShared;
            const { ending, data } = yield* content;
            const name = `${yield* newUlid}${ending}`;
            return yield* writes
              .withPermit(
                Effect.uninterruptible(
                  Effect.gen(function* () {
                    if (!reads.has(reading))
                      return yield* new Refused({ why: "its session was deleted" });
                    return yield* store(folder, name, data);
                  }),
                ),
              )
              .pipe(
                Effect.onError(() =>
                  Effect.ignore(
                    Effect.forEach(["", ".partial"], (end) =>
                      fs.remove(`${folder}/${name}${end}`, { force: true }),
                    ),
                  ),
                ),
                Effect.catchTag("PlatformError", ({ message }) =>
                  Effect.fail(new Refused({ why: `the download could not be stored: ${message}` })),
                ),
              );
          }).pipe(Effect.ensuring(Effect.sync(() => reads.delete(reading))));
        }),
      remove: (session: SessionId) =>
        writes.withPermit(
          Effect.suspend(() => {
            const folder = `${root}/${session}`;
            for (const reading of reads) if (reading.folder === folder) reads.delete(reading);
            return fs.remove(folder, { recursive: true, force: true });
          }),
        ),
    };
  });
