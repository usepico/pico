import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import { Actions } from "@usepico/kernel-api";
import { SessionsApi } from "@usepico/sessions/api";
import { TranscriptApi } from "@usepico/transcript/api";
import {
  archive,
  asUi,
  chmod,
  exists,
  hours,
  macrotasks,
  manyFiles,
  modeOf,
  namesIn,
  opened,
  put,
  readText,
  remove,
  removeAll,
  S1,
  S2,
  scratchOf,
  scriptedModels,
  swept,
  symlink,
  tempDir,
  warningsInto,
} from "../test/scratch.ts";

const untilMovedAway = (dir: string) =>
  Effect.repeat(namesIn(`${dir}/scratch`), {
    until: (names) => names.some((name) => name.startsWith(`${S1}.`)),
  });

describe("deleting a session", () => {
  it.effect(
    "answers Deleted once the session's scratch directory is gone, and leaves what a symlink in it points at and the directory of another session",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const mine = scratchOf(dir, S1);
        const outside = `${dir}/outside`;
        yield* put(`${outside}/kept`, "kept");
        yield* chmod(outside, 0o755);
        const deleted = yield* asUi(
          dir,
          yield* scriptedModels,
          Effect.gen(function* () {
            yield* opened(S1);
            yield* opened(S2);
            yield* put(`${mine}/nested/deep/file`);
            yield* put(`${scratchOf(dir, S2)}/file`);
            yield* symlink(outside, `${mine}/directory-link`);
            yield* symlink(`${outside}/kept`, `${mine}/nested/file-link`);
            yield* symlink(`${dir}/nowhere`, `${mine}/dangling`);
            yield* archive(S1);
            const { _tag } = yield* remove(S1);
            return { _tag, left: yield* namesIn(`${dir}/scratch`) };
          }),
        );
        expect(deleted).toStrictEqual({ _tag: "Deleted", left: [S2] });
        expect(yield* readText(`${outside}/kept`)).toBe("kept");
        expect(yield* modeOf(outside)).toBe(0o755);
        expect(yield* namesIn(scratchOf(dir, S2))).toStrictEqual(["file"]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "answers Deleted when the directory, or the one of every session, is already gone",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const deleted = yield* asUi(
          dir,
          yield* scriptedModels,
          Effect.gen(function* () {
            yield* opened(S1);
            yield* opened(S2);
            yield* archive(S1);
            yield* archive(S2);
            yield* removeAll(scratchOf(dir, S1));
            const { _tag: first } = yield* remove(S1);
            yield* removeAll(`${dir}/scratch`);
            const { _tag: second } = yield* remove(S2);
            return [first, second];
          }),
        );
        expect(deleted).toStrictEqual(["Deleted", "Deleted"]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "removes directories their owner may not write, read or enter, the session's own included",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const mine = scratchOf(dir, S1);
        const deleted = yield* asUi(
          dir,
          yield* scriptedModels,
          Effect.gen(function* () {
            yield* opened(S1);
            yield* put(`${mine}/module/read-only/file`);
            yield* put(`${mine}/closed/deep/file`);
            yield* chmod(`${mine}/module/read-only`, 0o555);
            yield* chmod(`${mine}/closed/deep`, 0);
            yield* chmod(`${mine}/closed`, 0);
            yield* chmod(mine, 0o555);
            yield* archive(S1);
            const { _tag } = yield* remove(S1);
            return { _tag, left: yield* namesIn(`${dir}/scratch`) };
          }),
        );
        expect(deleted).toStrictEqual({ _tag: "Deleted", left: [] });
      }).pipe(Effect.scoped),
  );

  it.effect("removes the directory of its child session too", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const seen = yield* asUi(
        dir,
        yield* scriptedModels,
        Effect.gen(function* () {
          yield* opened(S1);
          const spawned = yield* Actions.call(SessionsApi.actions.spawn, {
            session: S1,
            prompt: "Say ok",
            cwd: dir,
          });
          if (spawned._tag !== "Spawned") return yield* Effect.die("no child started");
          yield* Effect.repeat(exists(scratchOf(dir, spawned.session)), { until: (made) => made });
          yield* archive(S1);
          const { _tag } = yield* remove(S1);
          return { _tag, left: yield* namesIn(`${dir}/scratch`) };
        }),
      );
      expect(seen).toStrictEqual({ _tag: "Deleted", left: [] });
    }).pipe(Effect.scoped),
  );

  it.effect(
    "fails and keeps the session when the remove takes longer than 2 minutes, no sooner, and the next delete removes the rest",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const seen = yield* asUi(
          dir,
          yield* scriptedModels,
          Effect.gen(function* () {
            yield* opened(S1);
            yield* manyFiles(scratchOf(dir, S1));
            yield* archive(S1);
            const deleting = yield* Effect.forkScoped(Effect.result(remove(S1)));
            yield* untilMovedAway(dir);
            yield* TestClock.adjust("119 seconds");
            yield* macrotasks;
            const early = deleting.pollUnsafe();
            yield* TestClock.adjust("1 second");
            const { _tag: first } = yield* Fiber.join(deleting);
            const kept = yield* Actions.call(TranscriptApi.actions.session, { session: S1 });
            const { _tag: second } = yield* remove(S1);
            return {
              early,
              first,
              kept: kept?.id,
              second,
              left: yield* namesIn(`${dir}/scratch`),
            };
          }),
        );
        expect(seen).toStrictEqual({
          early: undefined,
          first: "Failure",
          kept: S1,
          second: "Deleted",
          left: [],
        });
      }).pipe(Effect.scoped),
    60_000,
  );

  it.effect(
    "answers Deleted while the hourly sweep removes the same directory, and neither fails",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const lines: Array<string> = [];
        const seen = yield* asUi(
          dir,
          yield* scriptedModels,
          Effect.gen(function* () {
            yield* opened(S1);
            yield* manyFiles(scratchOf(dir, S1));
            yield* archive(S1);
            yield* hours(71);
            yield* TestClock.adjust("1 hour");
            yield* untilMovedAway(dir);
            const { _tag } = yield* remove(S1);
            yield* swept;
            return { _tag, left: yield* namesIn(`${dir}/scratch`) };
          }),
        ).pipe(Effect.provide(warningsInto(lines)));
        expect(lines).toStrictEqual([]);
        expect(seen).toStrictEqual({ _tag: "Deleted", left: [] });
      }).pipe(Effect.scoped),
    60_000,
  );
});
