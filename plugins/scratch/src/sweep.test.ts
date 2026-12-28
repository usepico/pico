import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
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
  days,
  exists,
  hours,
  macrotasks,
  namesIn,
  naming,
  nextRequest,
  opened,
  put,
  readText,
  rename,
  S1,
  S2,
  scratchOf,
  scriptedModels,
  send,
  swept,
  tempDir,
  warningsInto,
} from "../test/scratch.ts";

const filled = (dir: string, session: SessionId) =>
  Effect.andThen(opened(session), put(`${scratchOf(dir, session)}/file`, `of ${session}`));

// Whether the file that filled wrote is there as it was, or gone.
const fileOf = (dir: string, session: SessionId) =>
  Effect.gen(function* () {
    const file = `${scratchOf(dir, session)}/file`;
    if (!(yield* exists(file))) return "gone";
    return (yield* readText(file)) === `of ${session}` ? "kept" : "changed";
  });

describe("the hourly sweep of the scratch directories", () => {
  it.effect("keeps the directory of a session that is archived, however long", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const seen = yield* asUi(
        dir,
        yield* scriptedModels,
        Effect.gen(function* () {
          yield* swept;
          yield* filled(dir, S1);
          yield* archive(S1);
          yield* days(10);
          return { file: yield* fileOf(dir, S1), entries: yield* readAll(S1) };
        }),
      );
      expect(seen.file).toBe("kept");
      expect(seen.entries.map(({ kind }) => kind)).toContain("archive");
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
    "leaves a directory that prune has claimed and not decided on to prune, and takes nothing of it",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const looking = yield* Deferred.make<void>();
        const lookedUp = yield* Deferred.make<void>();
        const seen = yield* asUi(
          dir,
          yield* scriptedModels,
          Effect.gen(function* () {
            yield* hours(1);
            yield* filled(dir, S1);
            yield* archive(S1);
            yield* days(4);
            yield* TestClock.adjust("59 minutes");
            yield* TestClock.adjust("59 seconds");
            const pruning = yield* Effect.forkScoped(
              Actions.call(ScratchApi.actions.prune, { archivedForDays: 3 }),
            );
            yield* Deferred.await(looking);
            yield* TestClock.adjust("2 seconds");
            yield* macrotasks;
            yield* archive(S1, false);
            yield* Deferred.succeed(lookedUp, undefined);
            const pruned = yield* Fiber.join(pruning);
            yield* macrotasks;
            return {
              pruned,
              file: yield* fileOf(dir, S1),
              names: yield* namesIn(`${dir}/scratch`),
            };
          }),
          {
            beforeRead: (session) =>
              Effect.flatMap(namesIn(`${dir}/scratch`), (names) =>
                names.includes(`${session}.claimed`)
                  ? Effect.andThen(Deferred.succeed(looking, undefined), Deferred.await(lookedUp))
                  : Effect.void,
              ),
          },
        );
        expect(seen).toStrictEqual({
          pruned: { deleted: 0, failed: 0 },
          file: "kept",
          names: [S1],
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "gives the files of a claim that a crash left back to their session when pico starts, and again when a request comes first",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const seen = [];
        for (const requested of [false, true]) {
          yield* asUi(dir, models, filled(dir, requested ? S2 : S1));
          const session = requested ? S2 : S1;
          yield* rename(scratchOf(dir, session), `${scratchOf(dir, session)}.claimed`);
          seen.push(
            yield* asUi(
              dir,
              models,
              Effect.gen(function* () {
                if (requested) {
                  yield* send(session);
                  yield* nextRequest(models);
                }
                yield* hours(1);
                return {
                  file: yield* fileOf(dir, session),
                  names: yield* namesIn(`${dir}/scratch`),
                };
              }),
            ),
          );
        }
        expect(seen).toStrictEqual([
          { file: "kept", names: [S1] },
          { file: "kept", names: [S1, S2] },
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps the files of a session created while the sweep looks up which sessions exist",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const looking = yield* Deferred.make<void>();
        const lookedUp = yield* Deferred.make<void>();
        let holding = false;
        const file = yield* asUi(
          dir,
          yield* scriptedModels,
          Effect.gen(function* () {
            yield* swept;
            yield* filled(dir, S1);
            holding = true;
            yield* TestClock.adjust("1 hour");
            yield* Deferred.await(looking);
            yield* filled(dir, S2);
            yield* Deferred.succeed(lookedUp, undefined);
            yield* swept;
            return yield* fileOf(dir, S2);
          }),
          {
            afterLookup: Effect.suspend(() =>
              holding
                ? Effect.andThen(Deferred.succeed(looking, undefined), Deferred.await(lookedUp))
                : Effect.void,
            ),
          },
        );
        expect(file).toBe("kept");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "does not hold up the start of pico",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        yield* asUi(dir, models, filled(dir, S1));
        const looking = yield* Deferred.make<void>();
        const start = asUi(dir, models, Effect.as(Deferred.await(looking), "started"), {
          afterLookup: Effect.andThen(Deferred.succeed(looking, undefined), Effect.never),
        });
        expect(
          yield* Effect.raceFirst(
            start,
            TestClock.withLive(Effect.delay(Effect.succeed("held up"), "10 seconds")),
          ),
        ).toBe("started");
      }).pipe(Effect.scoped),
    60_000,
  );

  it.effect(
    "holds up no other session's request while it looks a session up",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const looking = yield* Deferred.make<void>();
        const system = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* swept;
            yield* opened(S1);
            yield* create(S2);
            yield* TestClock.adjust("1 hour");
            yield* Deferred.await(looking);
            yield* send(S2);
            return yield* Effect.raceFirst(
              Effect.map(nextRequest(models), ({ input }) => input.system),
              TestClock.withLive(Effect.delay(Effect.succeed("held up"), "10 seconds")),
            );
          }),
          {
            afterRead: (session) =>
              session === S1
                ? Effect.andThen(Deferred.succeed(looking, undefined), Effect.never)
                : Effect.void,
          },
        );
        expect(system).toStrictEqual([naming(dir, S2)]);
      }).pipe(Effect.scoped),
    60_000,
  );
});
