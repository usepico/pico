import { describe, expect, it } from "@effect/vitest";
import { vi } from "vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";
import { Actions } from "@usepico/kernel-api";
import { ScratchApi } from "./api.ts";
import { SessionsApi } from "@usepico/sessions/api";
import { TranscriptApi } from "@usepico/transcript/api";
import {
  archive,
  asUi,
  chmod,
  create,
  exists,
  macrotasks,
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

// A remove that has begun goes on until the gate opens, as fs.rm goes on after its fiber is interrupted,
// so the test decides how long the disk takes.
const disk = vi.hoisted(() => ({
  gate: undefined as Promise<void> | undefined,
  started: 0,
  parent: "",
  listed: 0,
  running: 0,
  mostAtOnce: 0,
}));

// oxlint-disable-next-line eslint/no-restricted-properties -- the disk is the external boundary, and no other seam makes a remove take as long as the test wants
vi.mock("@effect/platform-bun/BunFileSystem", async (importOriginal) => {
  const original = await importOriginal<typeof import("@effect/platform-bun/BunFileSystem")>();
  return {
    ...original,
    layer: Layer.effect(
      FileSystem.FileSystem,
      Effect.map(Effect.provide(FileSystem.FileSystem, original.layer), (fs) => ({
        ...fs,
        readDirectory: (path, options) =>
          Effect.tap(fs.readDirectory(path, options), () =>
            Effect.sync(() => {
              if (path === disk.parent) disk.listed++;
            }),
          ),
        remove: (path, options) => {
          const { gate } = disk;
          if (gate === undefined || !path.includes(".removing-")) return fs.remove(path, options);
          return Effect.andThen(
            Effect.promise(async () => {
              disk.started++;
              disk.mostAtOnce = Math.max(disk.mostAtOnce, ++disk.running);
              await gate;
              disk.running--;
            }),
            fs.remove(path, options),
          );
        },
      })),
    ),
  };
});

const holdDisk = (dir: string) => {
  let release = () => {};
  Object.assign(disk, {
    parent: `${dir}/scratch`,
    started: 0,
    listed: 0,
    running: 0,
    mostAtOnce: 0,
  });
  disk.gate = new Promise<void>((resolve) => (release = resolve));
  return release;
};

describe("deleting a session", () => {
  it.effect(
    "answers Deleted once the session's scratch directory is gone, and leaves what a symlink in it points at, the directory of another session, what a remove of another session left, and a name it does not give",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const mine = scratchOf(dir, S1);
        const outside = `${dir}/outside`;
        yield* put(`${outside}/kept`, "kept");
        yield* put(`${outside}/nested/file`);
        yield* chmod(`${outside}/kept`, 0o640);
        yield* chmod(`${outside}/nested`, 0o750);
        yield* chmod(outside, 0o755);
        const deleted = yield* asUi(
          dir,
          yield* scriptedModels,
          Effect.gen(function* () {
            yield* opened(S1);
            yield* opened(S2);
            yield* swept;
            yield* put(`${mine}/nested/deep/file`);
            yield* put(`${scratchOf(dir, S2)}.removing-01KDVDNB2B3W6KX8M3RXZ0Q4QT/file`);
            yield* put(`${mine}/read-only/file`);
            yield* put(`${scratchOf(dir, S2)}/file`, "of S2");
            yield* put(`${scratchOf(dir, S1)}.removing-notes/file`);
            yield* symlink(outside, `${mine}/directory-link`);
            yield* symlink(outside, `${mine}/read-only/directory-link`);
            yield* symlink(`${outside}/kept`, `${mine}/nested/file-link`);
            yield* symlink(`${dir}/nowhere`, `${mine}/dangling`);
            yield* chmod(`${mine}/read-only`, 0o555);
            yield* archive(S1);
            const { _tag } = yield* remove(S1);
            return { _tag, left: yield* namesIn(`${dir}/scratch`) };
          }),
        );
        expect(deleted).toStrictEqual({
          _tag: "Deleted",
          left: [`${S1}.removing-notes`, S2, `${S2}.removing-01KDVDNB2B3W6KX8M3RXZ0Q4QT`],
        });
        expect(yield* readText(`${outside}/kept`)).toBe("kept");
        expect(yield* namesIn(`${outside}/nested`)).toStrictEqual(["file"]);
        expect(
          yield* Effect.forEach(["", "/nested", "/kept"], (at) => modeOf(`${outside}${at}`)),
        ).toStrictEqual([0o755, 0o750, 0o640]);
        expect(yield* readText(`${scratchOf(dir, S2)}/file`)).toBe("of S2");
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
            yield* opened(S2);
            yield* put(`${scratchOf(dir, S2)}/a/b/file`);
            yield* chmod(`${scratchOf(dir, S2)}/a/b`, 0o555);
            yield* chmod(`${scratchOf(dir, S2)}/a`, 0o555);
            yield* archive(S1);
            yield* archive(S2);
            const { _tag: first } = yield* remove(S1);
            const { _tag: second } = yield* remove(S2);
            return { first, second, left: yield* namesIn(`${dir}/scratch`) };
          }),
        );
        expect(deleted).toStrictEqual({ first: "Deleted", second: "Deleted", left: [] });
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
    "fails and keeps the session when the remove takes longer than 2 minutes, no sooner, and the next delete answers once the rest is gone",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const release = holdDisk(dir);
        const seen = yield* asUi(
          dir,
          yield* scriptedModels,
          Effect.gen(function* () {
            yield* swept;
            yield* opened(S1);
            yield* put(`${scratchOf(dir, S1)}/file`);
            yield* archive(S1);
            const deleting = yield* Effect.forkScoped(Effect.result(remove(S1)));
            yield* Effect.repeat(macrotasks, { until: () => disk.started > 0 });
            yield* TestClock.adjust("119 seconds");
            yield* macrotasks;
            const early = deleting.pollUnsafe();
            yield* TestClock.adjust("1 second");
            const { _tag: first } = yield* Fiber.join(deleting);
            const kept = yield* Actions.call(TranscriptApi.actions.session, { session: S1 });
            const listed = disk.listed;
            const again = yield* Effect.forkScoped(remove(S1));
            yield* Effect.repeat(macrotasks, { until: () => disk.listed > listed });
            yield* macrotasks;
            const waiting = again.pollUnsafe();
            const atOnce = disk.mostAtOnce;
            release();
            const { _tag: second } = yield* Fiber.join(again);
            const left = yield* namesIn(`${dir}/scratch`);
            return { early, first, kept: kept?.id === S1, waiting, atOnce, second, left };
          }),
        ).pipe(Effect.ensuring(Effect.sync(() => (disk.gate = undefined))));
        expect(seen).toStrictEqual({
          early: undefined,
          first: "Failure",
          kept: true,
          waiting: undefined,
          atOnce: 1,
          second: "Deleted",
          left: [],
        });
      }).pipe(Effect.scoped),
    60_000,
  );

  it.effect(
    "fails and keeps the session when a directory cannot be removed, and the next delete removes it",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const seen = yield* asUi(
          dir,
          yield* scriptedModels,
          Effect.gen(function* () {
            yield* create(S1);
            yield* swept;
            yield* put(`${scratchOf(dir, S1)}.removing-01KDVDNB2B3W6KX8M3RXZ0Q4QT/file`);
            yield* archive(S1);
            yield* chmod(`${dir}/scratch`, 0o500);
            const { _tag: first } = yield* Effect.result(remove(S1));
            yield* chmod(`${dir}/scratch`, 0o700);
            const kept = yield* Actions.call(TranscriptApi.actions.session, { session: S1 });
            const { _tag: second } = yield* remove(S1);
            return { first, kept: kept?.id, second, left: yield* namesIn(`${dir}/scratch`) };
          }),
        );
        expect(seen).toStrictEqual({ first: "Failure", kept: S1, second: "Deleted", left: [] });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "answers Deleted while prune removes the same directory, and neither fails",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const lines: Array<string> = [];
        const release = holdDisk(dir);
        const seen = yield* asUi(
          dir,
          yield* scriptedModels,
          Effect.gen(function* () {
            yield* swept;
            yield* opened(S1);
            yield* put(`${scratchOf(dir, S1)}/file`);
            yield* archive(S1);
            yield* TestClock.adjust("3 days");
            yield* swept;
            const pruning = yield* Effect.forkScoped(
              Actions.call(ScratchApi.actions.prune, { archivedForDays: 3 }),
            );
            yield* Effect.repeat(macrotasks, { until: () => disk.started > 0 });
            const listed = disk.listed;
            const deleting = yield* Effect.forkScoped(remove(S1));
            yield* Effect.repeat(macrotasks, { until: () => disk.listed > listed });
            yield* macrotasks;
            const waiting = deleting.pollUnsafe();
            const atOnce = disk.mostAtOnce;
            release();
            const { _tag } = yield* Fiber.join(deleting);
            const left = yield* namesIn(`${dir}/scratch`);
            const pruned = yield* Fiber.join(pruning);
            return { waiting, atOnce, _tag, left, pruned };
          }),
        ).pipe(
          Effect.provide(warningsInto(lines)),
          Effect.ensuring(Effect.sync(() => (disk.gate = undefined))),
        );
        expect(lines).toStrictEqual([]);
        expect(seen).toStrictEqual({
          waiting: undefined,
          atOnce: 1,
          _tag: "Deleted",
          left: [],
          pruned: { deleted: 1, failed: 0 },
        });
      }).pipe(Effect.scoped),
    60_000,
  );
});
