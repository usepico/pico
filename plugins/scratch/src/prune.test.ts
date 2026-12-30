import { describe, expect, it } from "@effect/vitest";
import { vi } from "vitest";
import * as Deferred from "effect/Deferred";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PlatformError from "effect/PlatformError";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as TestClock from "effect/testing/TestClock";
import { Actions } from "@usepico/kernel-api";
import { readAll } from "@usepico/loop/testing";
import type { SessionId } from "@usepico/transcript/api";
import { ScratchApi } from "./api.ts";
import {
  archive,
  asUi,
  chmod,
  create,
  exists,
  hours,
  macrotasks,
  manyFiles,
  namesIn,
  nextRequest,
  opened,
  put,
  readText,
  S1,
  S2,
  scratchOf,
  scriptedModels,
  send,
  swept,
  tempDir,
  warningsInto,
} from "../test/scratch.ts";

// File modes cannot fail a deletion, since removeTree sets them right, and a race with the removal is not
// certain, so the disk fails the removals that `removalFails` names.
const disk = vi.hoisted(() => ({ removalFails: (_path: string): boolean => false }));

// oxlint-disable-next-line eslint/no-restricted-properties -- the disk is the external boundary, and no other seam fails a deletion for certain
vi.mock("@effect/platform-bun/BunFileSystem", async (importOriginal) => {
  const original = await importOriginal<typeof import("@effect/platform-bun/BunFileSystem")>();
  return {
    ...original,
    layer: Layer.effect(
      FileSystem.FileSystem,
      Effect.map(Effect.provide(FileSystem.FileSystem, original.layer), (fs) => ({
        ...fs,
        remove: (path, options) =>
          disk.removalFails(path)
            ? Effect.fail(
                PlatformError.systemError({
                  _tag: "Busy",
                  module: "FileSystem",
                  method: "remove",
                  pathOrDescriptor: path,
                }),
              )
            : fs.remove(path, options),
      })),
    ),
  };
});

const prune = (archivedForDays: number) =>
  Actions.call(ScratchApi.actions.prune, { archivedForDays });

const filled = (dir: string, session: SessionId) =>
  Effect.andThen(opened(session), put(`${scratchOf(dir, session)}/file`, `of ${session}`));

// Whether the file that filled wrote is there as it was, or gone.
const fileOf = (dir: string, session: SessionId) =>
  Effect.gen(function* () {
    const file = `${scratchOf(dir, session)}/file`;
    if (!(yield* exists(file))) return "gone";
    return (yield* readText(file)) === `of ${session}` ? "kept" : "changed";
  });

describe("pico/scratch/prune", () => {
  it.effect(
    "deletes the directory of a session archived for the days given, no sooner, keeps the others, counts what it deleted, and leaves the sessions and their entries",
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
            yield* TestClock.adjust("1 hour");
            yield* archive(S2);
            const entries = yield* readAll(S1);
            const both = Effect.all([fileOf(dir, S1), fileOf(dir, S2)]);
            yield* TestClock.adjust("70 hours");
            const early = yield* prune(3);
            const at71hours = yield* both;
            yield* TestClock.adjust("1 hour");
            const first = yield* prune(3);
            const at72hours = yield* both;
            const again = yield* prune(3);
            return {
              early,
              at71hours,
              first,
              at72hours,
              again,
              after: yield* namesIn(`${dir}/scratch`),
              entries: { before: entries, after: yield* readAll(S1) },
            };
          }),
        );
        expect(seen).toStrictEqual({
          early: { deleted: 0, failed: 0 },
          at71hours: ["kept", "kept"],
          first: { deleted: 1, failed: 0 },
          at72hours: ["gone", "kept"],
          again: { deleted: 0, failed: 0 },
          after: [S2],
          entries: { before: seen.entries.before, after: seen.entries.before },
        });
        expect(seen.entries.before.map(({ kind }) => kind)).toContain("archive");
      }).pipe(Effect.scoped),
  );

  it.effect("refuses days that are not a whole number above 0, and deletes nothing", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const seen = yield* asUi(
        dir,
        yield* scriptedModels,
        Effect.gen(function* () {
          yield* filled(dir, S1);
          yield* archive(S1);
          yield* TestClock.adjust("10 days");
          const refused = [];
          for (const days of [0, -1, 1.5]) refused.push((yield* Effect.result(prune(days)))._tag);
          return { refused, file: yield* fileOf(dir, S1) };
        }),
      );
      expect(seen).toStrictEqual({ refused: ["Failure", "Failure", "Failure"], file: "kept" });
    }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps the files of a session that is unarchived, or was never archived, however old, and counts from its next archiving",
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
            yield* TestClock.adjust("2 days");
            yield* archive(S1, false);
            yield* TestClock.adjust("8 days");
            yield* prune(3);
            const active = yield* fileOf(dir, S1);
            yield* archive(S1);
            yield* TestClock.adjust("2 days");
            yield* prune(3);
            const archivedAgain = yield* fileOf(dir, S1);
            yield* TestClock.adjust("1 day");
            yield* prune(3);
            return { active, archivedAgain, left: yield* namesIn(`${dir}/scratch`) };
          }),
        );
        expect(seen).toStrictEqual({ active: "kept", archivedAgain: "kept", left: [S2] });
      }).pipe(Effect.scoped),
  );

  it.effect("counts the days from the archiving, also when pico restarts in between", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const models = yield* scriptedModels;
      yield* asUi(
        dir,
        models,
        Effect.gen(function* () {
          yield* filled(dir, S1);
          yield* archive(S1);
        }),
      );
      const restartedAfter = (time: Duration.Input) =>
        Effect.andThen(
          TestClock.adjust(time),
          asUi(dir, models, Effect.andThen(prune(3), fileOf(dir, S1))),
        );
      expect(yield* restartedAfter("2 days")).toBe("kept");
      expect(yield* restartedAfter("23 hours")).toBe("kept");
      expect(yield* restartedAfter("2 hours")).toBe("gone");
    }).pipe(Effect.scoped),
  );

  it.effect("leaves the directory of a session that no longer exists to the sweep", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const seen = yield* asUi(
        dir,
        yield* scriptedModels,
        Effect.gen(function* () {
          yield* swept;
          yield* put(`${scratchOf(dir, S1)}/file`);
          const pruned = yield* prune(1);
          const names = yield* namesIn(`${dir}/scratch`);
          return { pruned, names };
        }),
      );
      expect(seen).toStrictEqual({ pruned: { deleted: 0, failed: 0 }, names: [S1] });
    }).pipe(Effect.scoped),
  );

  it.effect(
    "puts the directory back when the session is unarchived after the first look, and the hourly sweep deletes nothing of it",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const looking = yield* Deferred.make<void>();
        const lookedUp = yield* Deferred.make<void>();
        let holding = false;
        const seen = yield* asUi(
          dir,
          yield* scriptedModels,
          Effect.gen(function* () {
            yield* swept;
            yield* filled(dir, S1);
            yield* archive(S1);
            yield* TestClock.adjust("4 days");
            yield* swept;
            holding = true;
            const pruning = yield* Effect.forkScoped(prune(3));
            yield* Deferred.await(looking);
            yield* archive(S1, false);
            yield* Deferred.succeed(lookedUp, undefined);
            const pruned = yield* Fiber.join(pruning);
            yield* hours(1);
            return {
              pruned,
              file: yield* fileOf(dir, S1),
              names: yield* namesIn(`${dir}/scratch`),
            };
          }),
          {
            afterRead: () =>
              holding
                ? Effect.andThen(
                    Effect.sync(() => (holding = false)),
                    Effect.andThen(Deferred.succeed(looking, undefined), Deferred.await(lookedUp)),
                  )
                : Effect.void,
          },
        );
        expect(seen).toStrictEqual({
          pruned: { deleted: 0, failed: 0 },
          file: "kept",
          names: [S1],
        });
      }).pipe(Effect.scoped),
  );

  it.effect("puts the directory back and counts it as failed when the second look fails", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      let broken = false;
      let armed = false;
      const seen = yield* asUi(
        dir,
        yield* scriptedModels,
        Effect.gen(function* () {
          yield* swept;
          yield* filled(dir, S1);
          yield* archive(S1);
          yield* TestClock.adjust("4 days");
          yield* swept;
          armed = true;
          const pruned = yield* prune(3);
          armed = false;
          broken = false;
          yield* hours(1);
          return { pruned, file: yield* fileOf(dir, S1), names: yield* namesIn(`${dir}/scratch`) };
        }),
        {
          failing: () => broken,
          afterRead: () => Effect.sync(() => (broken = armed)),
        },
      );
      expect(seen).toStrictEqual({ pruned: { deleted: 0, failed: 1 }, file: "kept", names: [S1] });
    }).pipe(Effect.scoped),
  );

  it.effect(
    "goes on with the others and counts a directory it could not move as failed, not deleted, and the next sweep gives its files back",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const lines: Array<string> = [];
        const seen = yield* asUi(
          dir,
          yield* scriptedModels,
          Effect.gen(function* () {
            yield* swept;
            yield* filled(dir, S1);
            yield* filled(dir, S2);
            yield* archive(S1);
            yield* archive(S2);
            yield* TestClock.adjust("4 days");
            yield* swept;
            const pruned = yield* prune(3);
            const left = yield* namesIn(`${dir}/scratch`);
            yield* chmod(`${dir}/scratch`, 0o700);
            yield* hours(1);
            return {
              pruned,
              left,
              after: yield* namesIn(`${dir}/scratch`),
              file: yield* fileOf(dir, S1),
            };
          }),
          {
            // The parent turns read-only once S1 is claimed, and writable again before S2 is looked at.
            afterRead: (session) =>
              session === S2
                ? chmod(`${dir}/scratch`, 0o700)
                : Effect.flatMap(namesIn(`${dir}/scratch`), (names) =>
                    names.includes(`${S1}.claimed`) ? chmod(`${dir}/scratch`, 0o500) : Effect.void,
                  ),
          },
        ).pipe(Effect.provide(warningsInto(lines)));
        expect(seen).toStrictEqual({
          pruned: { deleted: 1, failed: 1 },
          left: [`${S1}.claimed`, S2].filter((name) => name !== S2),
          after: [S1],
          file: "kept",
        });
        expect(lines.filter((line) => line.startsWith("pico/scratch"))).toHaveLength(1);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "goes on with the others and counts a directory it could not delete as failed, not deleted, and the next sweep removes what it moved",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const parent = `${dir}/scratch`;
        disk.removalFails = (path) => path.includes(`${S1}.removing-`);
        const seen = yield* asUi(
          dir,
          yield* scriptedModels,
          Effect.gen(function* () {
            yield* swept;
            for (const session of [S1, S2]) {
              yield* opened(session);
              yield* manyFiles(scratchOf(dir, session), 600);
              yield* archive(session);
            }
            yield* TestClock.adjust("4 days");
            yield* swept;
            const pruned = yield* prune(3);
            const left = (yield* namesIn(parent)).map((name) =>
              name.replace(/removing-.*/u, "removing"),
            );
            disk.removalFails = () => false;
            yield* hours(1);
            return {
              pruned,
              left: left.length,
              moved: left.filter((name) => name.includes(".removing")).length,
              after: yield* namesIn(parent),
            };
          }),
        );
        expect(seen).toStrictEqual({
          pruned: { deleted: 1, failed: 1 },
          left: 1,
          moved: 1,
          after: [],
        });
      }).pipe(Effect.scoped),
    60_000,
  );

  it.effect(
    "puts the whole directory back when a message unarchives the session while prune decides on it, and the request gets the same directory",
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
            yield* manyFiles(scratchOf(dir, S1), 3000);
            yield* archive(S1);
            yield* TestClock.adjust("3 days");
            yield* swept;
            holding = true;
            const pruning = yield* Effect.forkScoped(prune(3));
            yield* Deferred.await(looking);
            const sending = yield* Effect.forkScoped(send(S1));
            yield* Deferred.await(requesting);
            yield* macrotasks;
            yield* Deferred.succeed(lookedUp, undefined);
            yield* nextRequest(models);
            yield* Fiber.join(sending);
            return {
              pruned: yield* Fiber.join(pruning),
              left: yield* namesIn(`${dir}/scratch`),
              files: (yield* namesIn(scratchOf(dir, S1))).length,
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
        expect(seen).toStrictEqual({
          pruned: { deleted: 0, failed: 0 },
          left: [S1],
          files: 30,
        });
      }).pipe(Effect.scoped),
    60_000,
  );

  it.effect(
    "makes no directory for a request while prune has the old one claimed, so that it can put it back whole",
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
            yield* manyFiles(scratchOf(dir, S1), 60);
            yield* archive(S1);
            yield* TestClock.adjust("4 days");
            yield* swept;
            holding = true;
            const pruning = yield* Effect.forkScoped(prune(3));
            yield* Deferred.await(looking);
            const sending = yield* Effect.forkScoped(send(S1));
            yield* Deferred.await(requesting);
            yield* macrotasks;
            const madeMeanwhile = yield* exists(scratchOf(dir, S1));
            yield* Deferred.succeed(lookedUp, undefined);
            yield* nextRequest(models);
            yield* Fiber.join(sending);
            return {
              madeMeanwhile,
              pruned: yield* Fiber.join(pruning),
              files: (yield* namesIn(scratchOf(dir, S1))).length,
            };
          }),
          {
            beforeRead: (session) =>
              Effect.flatMap(namesIn(`${dir}/scratch`), (names) =>
                holding && names.includes(`${session}.claimed`)
                  ? Effect.andThen(Deferred.succeed(looking, undefined), Deferred.await(lookedUp))
                  : Effect.void,
              ),
            beforeRequest: Effect.suspend(() =>
              holding ? Deferred.succeed(requesting, undefined) : Effect.void,
            ),
          },
        );
        expect(seen).toStrictEqual({
          madeMeanwhile: false,
          pruned: { deleted: 0, failed: 0 },
          files: 30,
        });
      }).pipe(Effect.scoped),
    60_000,
  );

  it.effect(
    "keeps the files of a session unarchived after prune was interrupted between its claim and its second look, and the sweep gives them back",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const looking = yield* Deferred.make<void>();
        let looks = 0;
        let armed = false;
        const seen = yield* asUi(
          dir,
          yield* scriptedModels,
          Effect.gen(function* () {
            yield* swept;
            yield* filled(dir, S1);
            yield* archive(S1);
            yield* TestClock.adjust("4 days");
            yield* swept;
            armed = true;
            const pruning = yield* Effect.forkScoped(prune(3));
            yield* Deferred.await(looking);
            const whileClaimed = yield* namesIn(`${dir}/scratch`);
            yield* Fiber.interrupt(pruning);
            armed = false;
            yield* archive(S1, false);
            yield* hours(1);
            return {
              whileClaimed,
              file: yield* fileOf(dir, S1),
              names: yield* namesIn(`${dir}/scratch`),
            };
          }),
          {
            afterRead: () =>
              armed && ++looks === 2
                ? Effect.andThen(Deferred.succeed(looking, undefined), Effect.never)
                : Effect.void,
          },
        );
        expect(seen).toStrictEqual({ whileClaimed: [`${S1}.claimed`], file: "kept", names: [S1] });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "puts the directory back at once, before any sweep, when the second look ends in an error, and keeps it when the session is unarchived after",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        let looks = 0;
        let armed = false;
        const seen = yield* asUi(
          dir,
          yield* scriptedModels,
          Effect.gen(function* () {
            yield* swept;
            yield* filled(dir, S1);
            yield* archive(S1);
            yield* TestClock.adjust("4 days");
            yield* swept;
            armed = true;
            const pruned = yield* prune(3);
            armed = false;
            const right = yield* namesIn(`${dir}/scratch`);
            yield* archive(S1, false);
            yield* hours(1);
            return {
              pruned,
              right,
              file: yield* fileOf(dir, S1),
              names: yield* namesIn(`${dir}/scratch`),
            };
          }),
          {
            afterRead: () =>
              armed && ++looks === 2 ? Effect.die("the second look is broken") : Effect.void,
          },
        );
        expect(seen).toStrictEqual({
          pruned: { deleted: 0, failed: 1 },
          right: [S1],
          file: "kept",
          names: [S1],
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "gives a session whose directory it deleted the same part and an empty directory at its next message",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* swept;
            yield* put(`${scratchOf(dir, S1)}/file`);
            yield* create(S1);
            yield* archive(S1);
            yield* TestClock.adjust("3 days");
            yield* prune(3);
            const removed = !(yield* exists(scratchOf(dir, S1)));
            yield* send(S1);
            yield* nextRequest(models);
            return { removed, files: yield* namesIn(scratchOf(dir, S1)) };
          }),
        );
        expect(seen).toStrictEqual({ removed: true, files: [] });
      }).pipe(Effect.scoped),
  );
});
