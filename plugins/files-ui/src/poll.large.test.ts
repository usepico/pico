// @effect-diagnostics nodeBuiltinImport:off
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { appendFile, chmod, mkdir, rename, rm, symlink, writeFile } from "node:fs/promises";
import { system } from "@usepico/files-ui/testing";
import {
  listed,
  looksEvery,
  realLooksEvery,
  recording,
  seen,
  watched,
  withFilesUi,
} from "../test/files-ui.ts";

const size = (bytes: number) => (item: { readonly _tag: string; readonly file?: unknown }) =>
  item._tag === "Found" && (item.file as { readonly size?: number }).size === bytes;

const silent = Effect.acquireRelease(
  Effect.sync(() => {
    const { watch } = system;
    system.watch = ((path: string, options: object) =>
      (watch as (...rest: Array<unknown>) => ReturnType<typeof watch>)(
        path,
        options,
        () => {},
      )) as typeof watch;
    return watch;
  }),
  (watch) => Effect.sync(() => void (system.watch = watch)),
);

const noSpace = Effect.acquireRelease(
  Effect.sync(() => {
    const { watch } = system;
    system.watch = (() => {
      throw Object.assign(new Error("ENOSPC: no watches left"), { code: "ENOSPC" });
    }) as typeof watch;
    return watch;
  }),
  (watch) => Effect.sync(() => void (system.watch = watch)),
);

it.live(
  "shows each write to a file within 3 seconds, although the system reports none",
  () =>
    withFilesUi(({ dir }) =>
      Effect.gen(function* () {
        yield* realLooksEvery;
        yield* silent;
        yield* Effect.promise(() => writeFile(`${dir}/f`, "x"));
        const file = yield* watched(`${dir}/f`);
        yield* file.next(0, "3 seconds", size(1));
        yield* Effect.sleep("500 millis");
        yield* Effect.promise(() => appendFile(`${dir}/f`, "yy"));
        yield* file.next(1, "3 seconds", size(3));
        yield* Effect.promise(() => appendFile(`${dir}/f`, "z"));
        yield* file.next(2, "3 seconds", size(4));
        yield* Effect.sleep("2500 millis");
        expect(file.items.length).toBe(3);
        expect(file.failures).toStrictEqual([]);
      }),
    ),
  30_000,
);

it.live(
  "shows a file deleted, created again, replaced by rename, repointed by its link and made unreadable within 3 seconds, although the system reports none",
  () =>
    withFilesUi(({ dir }) =>
      Effect.gen(function* () {
        yield* realLooksEvery;
        yield* silent;
        yield* Effect.promise(async () => {
          await writeFile(`${dir}/f`, "x");
          await writeFile(`${dir}/a`, "aa");
          await writeFile(`${dir}/b`, "bbb");
          await symlink(`${dir}/a`, `${dir}/link`);
        });
        const file = yield* watched(`${dir}/f`);
        const link = yield* watched(`${dir}/link`);
        yield* file.next(0, "3 seconds", size(1));
        yield* link.next(0, "3 seconds", size(2));
        yield* Effect.promise(() => rm(`${dir}/f`));
        yield* file.next(1, "3 seconds", (item) => item._tag === "Missing");
        yield* Effect.promise(() => writeFile(`${dir}/f`, "xx"));
        yield* file.next(2, "3 seconds", size(2));
        yield* Effect.promise(async () => {
          await writeFile(`${dir}/new`, "xxxx");
          await rename(`${dir}/new`, `${dir}/f`);
        });
        yield* file.next(3, "3 seconds", size(4));
        yield* Effect.promise(async () => {
          await rm(`${dir}/link`);
          await symlink(`${dir}/b`, `${dir}/link`);
        });
        yield* link.next(1, "3 seconds", size(3));
        yield* Effect.promise(() => chmod(`${dir}/f`, 0o000));
        yield* Effect.addFinalizer(() => Effect.promise(() => chmod(`${dir}/f`, 0o600)));
        yield* file.next(4, "3 seconds", (item) => item._tag === "Unreadable");
        expect(file.failures).toStrictEqual([]);
      }),
    ),
  30_000,
);

it.live(
  "shows a file's writes within 3 seconds when the system cannot watch its folder",
  () =>
    withFilesUi(({ dir }) =>
      Effect.gen(function* () {
        yield* realLooksEvery;
        yield* noSpace;
        yield* Effect.promise(() => writeFile(`${dir}/f`, "x"));
        const file = yield* watched(`${dir}/f`);
        yield* file.next(0, "3 seconds", size(1));
        yield* Effect.promise(() => appendFile(`${dir}/f`, "yy"));
        yield* file.next(1, "3 seconds", size(3));
        expect(file.failures).toStrictEqual([]);
      }),
    ),
  30_000,
);

it.live(
  "lists a folder in full within 6 seconds of an entry added, grown and removed that the system does not report",
  () =>
    withFilesUi(({ dir }) =>
      Effect.gen(function* () {
        yield* realLooksEvery;
        yield* silent;
        yield* Effect.promise(async () => {
          await mkdir(`${dir}/d`);
          await writeFile(`${dir}/d/f`, "x");
          await writeFile(`${dir}/d/gone`, "");
        });
        const list = yield* listed(`${dir}/d`);
        yield* list.next(0, "3 seconds", ({ entries }) => entries.length === 2);
        yield* Effect.sleep("500 millis");
        yield* Effect.promise(async () => {
          await appendFile(`${dir}/d/f`, "yy");
          await writeFile(`${dir}/d/g`, "");
          await rm(`${dir}/d/gone`);
        });
        const now = yield* list.next(
          1,
          "6 seconds",
          ({ entries }) =>
            entries
              .map((entry) => `${entry.name}:${entry.size}`)
              .sort()
              .join() === "f:3,g:0",
        );
        expect(now.truncated).toBe(false);
        expect(list.failures).toStrictEqual([]);
      }),
    ),
  30_000,
);

it.live(
  "lists a folder in full within 6 seconds of an entry that grows, however often another entry reports a change",
  () =>
    withFilesUi(({ dir }) =>
      Effect.gen(function* () {
        yield* realLooksEvery;
        yield* recording;
        seen.only = "busy";
        yield* Effect.promise(async () => {
          await mkdir(`${dir}/d`);
          await writeFile(`${dir}/d/busy`, "");
          await writeFile(`${dir}/d/quiet`, "x");
        });
        const list = yield* listed(`${dir}/d`);
        yield* list.next(0, "3 seconds", () => true);
        yield* Effect.sleep("500 millis");
        yield* Effect.promise(() => appendFile(`${dir}/d/quiet`, "yy"));
        for (let beat = 0; beat < 22; beat++) {
          for (const report of seen.listeners) report("change", "busy");
          yield* Effect.sleep("250 millis");
        }
        yield* list.next(
          1,
          "1 second",
          ({ entries }) => entries.find((entry) => entry.name === "quiet")?.size === 3,
        );
        expect(list.failures).toStrictEqual([]);
      }),
    ),
  30_000,
);

it.live(
  "waits its interval after a look has ended, however long the look took",
  () =>
    withFilesUi(({ dir }) =>
      Effect.gen(function* () {
        yield* looksEvery({ file: 500, folder: 500 });
        yield* silent;
        yield* Effect.promise(() => writeFile(`${dir}/f`, "x"));
        const { stat } = system;
        const starts: Array<number> = [];
        system.stat = ((target: string, ...rest: Array<unknown>) => {
          if (target !== `${dir}/f`)
            return (stat as (...args: Array<unknown>) => unknown)(target, ...rest);
          // @effect-diagnostics-next-line globalDate:off -- the double stands in for a system call, outside any Effect
          starts.push(Date.now());
          // The first two looks are quick: opening the watchers asks for one more look at once.
          // @effect-diagnostics-next-line globalTimers:off -- the double stands in for a slow system call, outside any Effect
          return new Promise((done) => setTimeout(done, starts.length > 2 ? 700 : 0)).then(() =>
            (stat as (...args: Array<unknown>) => unknown)(target, ...rest),
          );
        }) as unknown as typeof stat;
        yield* Effect.addFinalizer(() => Effect.sync(() => void (system.stat = stat)));
        yield* Effect.scoped(
          Effect.gen(function* () {
            yield* watched(`${dir}/f`);
            yield* Effect.sleep("5 seconds");
          }),
        );
        expect(starts.length).toBeGreaterThanOrEqual(5);
        for (let at = 3; at < starts.length; at++)
          expect((starts[at] ?? 0) - (starts[at - 1] ?? 0)).toBeGreaterThanOrEqual(1150);
      }),
    ),
  30_000,
);

const statsOf = (path: string) => {
  const { stat } = system;
  const calls: Array<string> = [];
  system.stat = ((target: string, ...rest: Array<unknown>) => {
    if (target === path) calls.push(target);
    return (stat as (...args: Array<unknown>) => Promise<unknown>)(target, ...rest);
  }) as unknown as typeof stat;
  return { calls, restore: () => void (system.stat = stat) };
};

const stops = (follow: "watch" | "list") =>
  withFilesUi(({ dir }) =>
    Effect.gen(function* () {
      yield* looksEvery({ file: 100, folder: 100 });
      yield* Effect.promise(() => writeFile(`${dir}/f`, "x"));
      const path = follow === "watch" ? `${dir}/f` : dir;
      const counted = statsOf(path);
      yield* Effect.addFinalizer(() => Effect.sync(counted.restore));
      yield* Effect.scoped(
        Effect.gen(function* () {
          const stream = follow === "watch" ? yield* watched(path) : yield* listed(path);
          yield* stream.next(0, "3 seconds", () => true);
          yield* Effect.sleep("1 second");
          expect(counted.calls.length).toBeGreaterThan(2);
        }),
      );
      yield* Effect.sleep("300 millis");
      const after = counted.calls.length;
      yield* Effect.sleep("1 second");
      expect(counted.calls.length).toBe(after);
    }),
  );

it.live("stops looking at a file when its stream ends", () => stops("watch"), 30_000);

it.live("stops looking at a folder when its stream ends", () => stops("list"), 30_000);
