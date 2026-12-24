import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import { readAll } from "@usepico/loop/testing";
import type { SessionId } from "@usepico/transcript/api";
import {
  archive,
  asUi,
  chmod,
  create,
  days,
  exists,
  hours,
  macrotasks,
  manyFiles,
  namesIn,
  naming,
  nextRequest,
  opened,
  put,
  S1,
  S2,
  scratchOf,
  scriptedModels,
  send,
  swept,
  systemOf,
  tempDir,
  warningsInto,
} from "../test/scratch.ts";

const filled = (dir: string, session: SessionId) =>
  Effect.andThen(opened(session), put(`${scratchOf(dir, session)}/file`));

const kept = (dir: string, session: SessionId) => exists(`${scratchOf(dir, session)}/file`);

describe("the hourly sweep of the scratch directories", () => {
  it.effect(
    "removes the directory of a session archived for 3 days, keeps one archived for less, and leaves the sessions and their entries",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const seen = yield* asUi(
          dir,
          yield* scriptedModels,
          Effect.gen(function* () {
            yield* swept;
            yield* filled(dir, S1);
            yield* filled(dir, S2);
            yield* TestClock.adjust("59 minutes");
            yield* archive(S1);
            yield* TestClock.adjust("1 minute");
            yield* hours(1);
            yield* archive(S2);
            const entries = yield* readAll(S1);
            const both = Effect.all([kept(dir, S1), kept(dir, S2)]);
            yield* hours(70);
            const at71hours = yield* both;
            yield* hours(1);
            const at72hours = yield* both;
            yield* hours(1);
            return {
              at71hours,
              at72hours,
              after: yield* namesIn(`${dir}/scratch`),
              sameEntries: (yield* readAll(S1)).length === entries.length,
            };
          }),
        );
        expect(seen).toStrictEqual({
          at71hours: [true, true],
          at72hours: [false, true],
          after: [],
          sameEntries: true,
        });
      }).pipe(Effect.scoped),
  );

  it.effect("counts the 3 days from the archiving, also when pico restarts in between", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const models = yield* scriptedModels;
      yield* asUi(
        dir,
        models,
        Effect.gen(function* () {
          yield* filled(dir, S1);
          yield* filled(dir, S2);
          yield* archive(S1);
          yield* TestClock.adjust("2 hours");
          yield* archive(S2);
        }),
      );
      const restartedAfter = (time: Duration.Input) =>
        Effect.andThen(
          TestClock.adjust(time),
          asUi(dir, models, Effect.andThen(swept, Effect.all([kept(dir, S1), kept(dir, S2)]))),
        );
      expect(yield* restartedAfter("22 hours")).toStrictEqual([true, true]);
      expect(yield* restartedAfter("1 day")).toStrictEqual([true, true]);
      expect(yield* restartedAfter("23 hours")).toStrictEqual([true, true]);
      expect(yield* restartedAfter("61 minutes")).toStrictEqual([false, true]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps the files of a session unarchived in time, however old, and counts 3 days again from its next archiving",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const seen = yield* asUi(
          dir,
          yield* scriptedModels,
          Effect.gen(function* () {
            yield* filled(dir, S1);
            yield* filled(dir, S2);
            yield* archive(S1);
            yield* days(2);
            yield* archive(S1, false);
            yield* days(8);
            const active = yield* kept(dir, S1);
            yield* archive(S1);
            yield* days(2);
            const archivedAgain = yield* kept(dir, S1);
            yield* days(1);
            return { active, archivedAgain, left: yield* namesIn(`${dir}/scratch`) };
          }),
        );
        expect(seen).toStrictEqual({ active: true, archivedAgain: true, left: [S2] });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "removes the directory of a session that no longer exists and what an interrupted remove left, and touches no name it does not give",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const left = yield* asUi(
          dir,
          yield* scriptedModels,
          Effect.gen(function* () {
            yield* swept;
            yield* filled(dir, S1);
            yield* put(`${scratchOf(dir, S2)}/file`);
            yield* put(`${scratchOf(dir, S1)}.removing-01KDVDNB2B3W6KX8M3RXZ0Q4QT/file`);
            yield* put(`${scratchOf(dir, S1)}.removing-notes/file`);
            yield* put(
              `${scratchOf(dir, S1)}.removing-notes.removing-01KDVDNB2B3W6KX8M3RXZ0Q4QT/file`,
            );
            yield* put(`${dir}/scratch/notes/file`);
            yield* put(`${dir}/scratch/notes.removing-01KDVDNB2B3W6KX8M3RXZ0Q4QT/file`);
            yield* hours(1);
            return yield* namesIn(`${dir}/scratch`);
          }),
        );
        expect(left).toStrictEqual([
          S1,
          `${S1}.removing-notes`,
          `${S1}.removing-notes.removing-01KDVDNB2B3W6KX8M3RXZ0Q4QT`,
          "notes",
          "notes.removing-01KDVDNB2B3W6KX8M3RXZ0Q4QT",
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps a directory whose session it cannot look up and says so, goes on with the others, and removes it once the lookup works",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const lines: Array<string> = [];
        let broken = true;
        const seen = yield* asUi(
          dir,
          yield* scriptedModels,
          Effect.gen(function* () {
            yield* swept;
            yield* put(`${scratchOf(dir, S1)}/file`);
            yield* put(`${scratchOf(dir, S2)}/file`);
            yield* hours(1);
            const names = yield* namesIn(`${dir}/scratch`);
            broken = false;
            yield* hours(1);
            return { names, after: yield* namesIn(`${dir}/scratch`) };
          }),
          { failing: (session) => broken && session === S1 },
        ).pipe(Effect.provide(warningsInto(lines)));
        expect(seen).toStrictEqual({ names: [S1], after: [] });
        expect(lines.filter((line) => line.startsWith("pico/scratch"))).toHaveLength(1);
      }).pipe(Effect.scoped),
  );

  it.effect("sweeps again after a sweep that could not list the directories", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const lines: Array<string> = [];
      const left = yield* asUi(
        dir,
        yield* scriptedModels,
        Effect.gen(function* () {
          yield* swept;
          yield* put(`${scratchOf(dir, S1)}/file`);
          yield* chmod(`${dir}/scratch`, 0);
          yield* hours(1);
          yield* chmod(`${dir}/scratch`, 0o700);
          yield* hours(1);
          return yield* namesIn(`${dir}/scratch`);
        }),
      ).pipe(Effect.provide(warningsInto(lines)));
      expect(left).toStrictEqual([]);
      expect(lines.filter((line) => line.startsWith("pico/scratch"))).toHaveLength(1);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "leaves the new directory of a session unarchived after its 3 days, while the sweep decides on it, which is empty when the model gets the request, before the old one is gone",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const looking = yield* Deferred.make<void>();
        const lookedUp = yield* Deferred.make<void>();
        const requesting = yield* Deferred.make<void>();
        let holding = false;
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* opened(S1);
            yield* manyFiles(scratchOf(dir, S1));
            yield* archive(S1);
            yield* hours(71);
            holding = true;
            yield* TestClock.adjust("1 hour");
            yield* Deferred.await(looking);
            const sending = yield* Effect.forkScoped(send(S1));
            yield* Deferred.await(requesting);
            yield* macrotasks;
            yield* Deferred.succeed(lookedUp, undefined);
            yield* nextRequest(models);
            const empty = yield* namesIn(scratchOf(dir, S1));
            const stillRemoving = (yield* namesIn(`${dir}/scratch`)).length === 2;
            yield* put(`${scratchOf(dir, S1)}/new`);
            yield* Fiber.join(sending);
            yield* swept;
            return {
              empty,
              stillRemoving,
              left: yield* namesIn(`${dir}/scratch`),
              files: yield* namesIn(scratchOf(dir, S1)),
            };
          }),
          {
            afterRead: () =>
              holding
                ? Effect.andThen(Deferred.succeed(looking, undefined), Deferred.await(lookedUp))
                : Effect.void,
            beforeRequest: Effect.suspend(() =>
              holding ? Deferred.succeed(requesting, undefined) : Effect.void,
            ),
          },
        );
        expect(seen).toStrictEqual({ empty: [], stillRemoving: true, left: [S1], files: ["new"] });
      }).pipe(Effect.scoped),
    60_000,
  );

  it.effect(
    "keeps the files of a session unarchived within its 3 days while the sweep decides on it, also when the decision comes later",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const looking = yield* Deferred.make<void>();
        const lookedUp = yield* Deferred.make<void>();
        let holding = false;
        const files = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* swept;
            yield* filled(dir, S1);
            yield* TestClock.adjust("1 second");
            yield* archive(S1);
            yield* TestClock.adjust("59 minutes");
            yield* TestClock.adjust("59 seconds");
            yield* hours(70);
            holding = true;
            yield* TestClock.adjust("1 hour");
            yield* Deferred.await(looking);
            yield* send(S1);
            yield* TestClock.adjust("1 second");
            yield* Deferred.succeed(lookedUp, undefined);
            yield* nextRequest(models);
            yield* swept;
            return yield* namesIn(scratchOf(dir, S1));
          }),
          {
            afterRead: () =>
              holding
                ? Effect.andThen(Deferred.succeed(looking, undefined), Deferred.await(lookedUp))
                : Effect.void,
          },
        );
        expect(files).toStrictEqual(["file"]);
      }).pipe(Effect.scoped),
  );

  it.effect("holds up no other session's request while it looks a session up", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const models = yield* scriptedModels;
      const looking = yield* Deferred.make<void>();
      const { input } = yield* asUi(
        dir,
        models,
        Effect.gen(function* () {
          yield* swept;
          yield* opened(S1);
          yield* create(S2);
          yield* TestClock.adjust("1 hour");
          yield* Deferred.await(looking);
          yield* send(S2);
          const request = yield* Effect.forkScoped(nextRequest(models));
          yield* Effect.raceFirst(
            Fiber.await(request),
            TestClock.withLive(Effect.sleep("2 seconds")),
          );
          yield* TestClock.adjust("11 seconds");
          return yield* Fiber.join(request);
        }),
        {
          afterRead: (session) =>
            session === S1
              ? Effect.andThen(Deferred.succeed(looking, undefined), Effect.never)
              : Effect.void,
        },
      );
      expect(input.system).toStrictEqual([naming(dir, S2)]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "gives a session whose directory it removed the same part and an empty directory at its next message",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* create(S1);
            const before = yield* systemOf(S1);
            yield* put(`${scratchOf(dir, S1)}/file`);
            yield* archive(S1);
            yield* days(3);
            const removed = !(yield* exists(scratchOf(dir, S1)));
            yield* send(S1);
            const { input } = yield* nextRequest(models);
            return {
              before,
              removed,
              after: input.system,
              files: yield* namesIn(scratchOf(dir, S1)),
            };
          }),
        );
        expect(seen).toStrictEqual({
          before: [naming(dir, S1)],
          removed: true,
          after: seen.before,
          files: [],
        });
      }).pipe(Effect.scoped),
  );
});
