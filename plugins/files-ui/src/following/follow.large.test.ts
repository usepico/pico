// @effect-diagnostics nodeBuiltinImport:off
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { appendFile, mkdir, rm, writeFile } from "node:fs/promises";
import type { Listing } from "@usepico/files-ui/api";
import { listed, recording, seen, watched, withFilesUi } from "../../test/files-ui.ts";

it.live(
  "opens no watcher once its stream has ended, even when it ended during the first look",
  () =>
    Effect.gen(function* () {
      yield* recording;
      yield* withFilesUi(({ dir }) =>
        Effect.gen(function* () {
          yield* Effect.promise(() => mkdir(`${dir}/a/b/c`, { recursive: true }));
          yield* Effect.promise(() => writeFile(`${dir}/a/b/c/f`, "x"));
          for (let wait = 0; wait < 16; wait++)
            yield* Effect.scoped(
              Effect.gen(function* () {
                yield* watched(`${dir}/a/b/c/f`);
                yield* listed(`${dir}/a/b/c`);
                yield* Effect.sleep(`${wait / 2} millis`);
              }),
            );
        }),
      );
      yield* Effect.sleep("500 millis");
      expect(seen.live.size).toBe(0);
    }),
);

it.live(
  "stats only the entry an event names when the list already holds it",
  () =>
    withFilesUi(({ dir }) =>
      Effect.gen(function* () {
        yield* recording;
        yield* Effect.promise(async () => {
          await mkdir(`${dir}/big`);
          for (let at = 0; at < 5001; at += 500)
            await Promise.all(
              Array.from({ length: Math.min(500, 5001 - at) }, (_, index) =>
                writeFile(`${dir}/big/f${at + index}`, "x"),
              ),
            );
        });
        const list = yield* listed(`${dir}/big`);
        const first: Listing = yield* list.next(0, "5 seconds", () => true);
        const held = first.entries[0]?.name ?? "";
        // macOS may report the changes of a folder just filled, to it or to its parent, for a while after a watcher opens, and each report lists the folder again. Only a report naming the held entry gets through, so the test is about one event.
        seen.only = held;
        yield* Effect.sleep("2 seconds");
        const reads = seen.readdirs.filter((path) => path === `${dir}/big`).length;
        yield* Effect.promise(() => appendFile(`${dir}/big/${held}`, "yy"));
        const next = yield* list.next(
          1,
          "2 seconds",
          ({ entries }) => entries.find(({ name }) => name === held)?.size === 3,
        );
        expect(next.entries.length).toBe(5000);
        expect(seen.readdirs.filter((path) => path === `${dir}/big`).length).toBe(reads);
      }),
    ),
  30_000,
);

it.live("goes on following in one stream when another stream on the same folder ends", () =>
  withFilesUi(({ dir }) =>
    Effect.gen(function* () {
      yield* Effect.promise(() => mkdir(`${dir}/d`));
      yield* Effect.promise(() => writeFile(`${dir}/d/f`, "x"));
      const list = yield* listed(`${dir}/d`);
      yield* list.next(0, "1 second", () => true);
      yield* Effect.scoped(
        Effect.gen(function* () {
          const file = yield* watched(`${dir}/d/f`);
          yield* file.next(0, "1 second", () => true);
        }),
      );
      yield* Effect.sleep("500 millis");
      yield* Effect.promise(() => appendFile(`${dir}/d/f`, "yy"));
      yield* list.next(1, "1 second", ({ entries }) => entries[0]?.size === 3);
    }),
  ),
);

const replaceFolder = (folder: string, body: string) =>
  Effect.promise(async () => {
    await rm(folder, { recursive: true });
    await mkdir(folder);
    await writeFile(`${folder}/f`, body);
  });

const opens = (folder: string) => seen.opened.filter((path) => path === folder).length;

// A stream shows a replaced folder's new content as soon as it reads it again, which may be before macOS has reported the replacement to the folder's parent, so the reopen follows a moment after.
const reopenedAfter = (folder: string, before: number) =>
  Effect.gen(function* () {
    for (let waited = 0; waited < 2_000 && opens(folder) <= before; waited += 10)
      yield* Effect.sleep("10 millis");
    expect(opens(folder)).toBeGreaterThan(before);
  });

it.live(
  "opens a folder again for a stream that still holds it after another stream that did so left",
  () =>
    withFilesUi(({ dir }) =>
      Effect.gen(function* () {
        yield* recording;
        const folder = `${dir}/d`;
        yield* Effect.promise(() => mkdir(folder));
        yield* Effect.promise(() => writeFile(`${folder}/f`, "x"));
        const file = yield* watched(`${folder}/f`);
        yield* file.next(0, "1 second", () => true);
        yield* Effect.scoped(
          Effect.gen(function* () {
            const list = yield* listed(folder);
            yield* list.next(0, "1 second", () => true);
            const before = opens(folder);
            yield* replaceFolder(folder, "xx");
            yield* list.next(1, "2 seconds", ({ entries }) => entries[0]?.size === 2);
            yield* file.next(1, "2 seconds", () => true);
            yield* reopenedAfter(folder, before);
          }),
        );
        yield* Effect.sleep("400 millis");
        const before = opens(folder);
        yield* replaceFolder(folder, "xxx");
        yield* file.next(2, "2 seconds", () => true);
        yield* reopenedAfter(folder, before);
      }),
    ),
);

it.live(
  "tells every stream on a folder that it could not be watched again, so each lists it again every 5 seconds",
  () =>
    withFilesUi(({ dir }) =>
      Effect.gen(function* () {
        yield* recording;
        const folder = `${dir}/d`;
        yield* Effect.promise(() => mkdir(folder));
        yield* Effect.promise(() => writeFile(`${folder}/f`, "x"));
        const file = yield* watched(`${folder}/f`);
        const list = yield* listed(folder);
        yield* file.next(0, "1 second", () => true);
        yield* list.next(0, "1 second", () => true);
        seen.failing = true;
        yield* replaceFolder(folder, "x");
        yield* Effect.sleep("600 millis");
        yield* Effect.promise(() => appendFile(`${folder}/f`, "abc"));
        yield* file.next(
          1,
          "8 seconds",
          (item) => item._tag === "Found" && item.file.kind === "file" && item.file.size === 4,
        );
        yield* list.next(1, "8 seconds", ({ entries }) => entries[0]?.size === 4);
      }),
    ),
  30_000,
);

it.live(
  "lists exactly 5000 entries and no truncation when one of 5001 files goes while it is read",
  () =>
    withFilesUi(({ dir }) =>
      Effect.gen(function* () {
        yield* recording;
        yield* Effect.promise(async () => {
          await mkdir(`${dir}/big`);
          for (let at = 0; at < 5001; at += 500)
            await Promise.all(
              Array.from({ length: Math.min(500, 5001 - at) }, (_, index) =>
                writeFile(`${dir}/big/f${at + index}`, "x"),
              ),
            );
        });
        seen.afterReaddir = () => rm(`${dir}/big/f7`);
        const list = yield* listed(`${dir}/big`);
        const first: Listing = yield* list.next(0, "5 seconds", () => true);
        expect([first.entries.length, first.truncated]).toStrictEqual([5000, false]);
      }),
    ),
  30_000,
);

it.live(
  "watches the folder a file appears in when that folder is made while the first watcher starts",
  () =>
    withFilesUi(({ dir }) =>
      Effect.gen(function* () {
        yield* recording;
        yield* Effect.promise(() => mkdir(`${dir}/t`));
        seen.beforeWatch = () => {
          mkdirSync(`${dir}/t/a`);
          writeFileSync(`${dir}/t/a/f`, "x");
        };
        const file = yield* watched(`${dir}/t/a/f`);
        yield* file.next(
          0,
          "3 seconds",
          (item) => item._tag === "Found" && item.file.kind === "file" && item.file.size === 1,
        );
        yield* Effect.promise(() => appendFile(`${dir}/t/a/f`, "yy"));
        yield* file.next(
          1,
          "3 seconds",
          (item) => item._tag === "Found" && item.file.kind === "file" && item.file.size === 3,
        );
      }),
    ),
);

it.live(
  "reads a path again after its folder's watcher has started, as a watcher may miss what happens just after it opens",
  () =>
    withFilesUi(({ dir }) =>
      Effect.gen(function* () {
        yield* recording;
        yield* Effect.promise(() => mkdir(`${dir}/t`));
        seen.deafMs = 40;
        seen.beforeWatch = () => {
          // @effect-diagnostics-next-line globalTimers:off -- the change must come from outside the stream under test
          setTimeout(() => writeFileSync(`${dir}/t/f`, "x"), 20);
        };
        const file = yield* watched(`${dir}/t/f`);
        yield* file.next(0, "3 seconds", (item) => item._tag === "Found");
      }),
    ),
);

it.live(
  "reads what a view shows again after another watcher opens, as the open ones then miss changes",
  () =>
    withFilesUi(({ dir }) =>
      Effect.gen(function* () {
        yield* recording;
        yield* Effect.promise(async () => {
          await mkdir(`${dir}/t`);
          await mkdir(`${dir}/u`);
          await writeFile(`${dir}/t/f`, "x");
        });
        const file = yield* watched(`${dir}/t/f`);
        yield* file.next(0, "3 seconds", () => true);
        yield* Effect.sleep("300 millis");
        seen.deafMs = 40;
        seen.beforeWatch = () => {
          // @effect-diagnostics-next-line globalTimers:off -- the change must come from outside the stream under test
          setTimeout(() => appendFileSync(`${dir}/t/f`, "yy"), 20);
        };
        yield* watched(`${dir}/u/g`);
        yield* file.next(
          1,
          "3 seconds",
          (item) => item._tag === "Found" && item.file.kind === "file" && item.file.size === 3,
        );
      }),
    ),
);
