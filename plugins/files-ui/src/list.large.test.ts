// @effect-diagnostics nodeBuiltinImport:off
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { appendFile, mkdir, rename, rm, symlink, writeFile } from "node:fs/promises";
import type { Listing } from "@usepico/files-ui/api";
import { listed, withFilesUi } from "../test/files-ui.ts";

const names = ({ entries }: Listing) => entries.map(({ name }) => name).toSorted();
const sized = (name: string, size: number) => (listing: Listing) =>
  listing.entries.some((entry) => entry.name === name && entry.size === size);

const filesIn = (folder: string, count: number, prefix = "f") =>
  Effect.promise(async () => {
    await mkdir(folder, { recursive: true });
    for (let at = 0; at < count; at += 500)
      await Promise.all(
        Array.from({ length: Math.min(500, count - at) }, (_, index) =>
          writeFile(`${folder}/${prefix}${at + index}`, "x"),
        ),
      );
  });

it.live("lists 5000 of 5001 files with truncated true", () =>
  withFilesUi(({ dir }) =>
    Effect.gen(function* () {
      yield* filesIn(`${dir}/big`, 5001);
      const list = yield* listed(`${dir}/big`);
      const first = yield* list.next(0, "5 seconds", () => true);
      expect([first.entries.length, first.truncated]).toStrictEqual([5000, true]);
    }),
  ),
);

it.live(
  "lists a folder again when an entry is added, grows although the folder's own mtime stays, or is removed",
  () =>
    withFilesUi(({ dir }) =>
      Effect.gen(function* () {
        const folder = `${dir}/d`;
        yield* filesIn(folder, 3);
        yield* Effect.promise(async () => {
          await mkdir(`${folder}/sub`);
          await symlink(`${folder}/sub`, `${folder}/link`);
        });
        const list = yield* listed(folder);
        const first = yield* list.next(0, "1 second", () => true);
        expect(names(first)).toStrictEqual(["f0", "f1", "f2", "link", "sub"]);
        expect(
          first.entries
            .filter(({ name }) => !name.startsWith("f"))
            .toSorted((a, b) => a.name.localeCompare(b.name))
            .map(({ name, kind, size }) => [name, kind, size]),
        ).toStrictEqual([
          ["link", "directory", 0],
          ["sub", "directory", 0],
        ]);
        yield* Effect.promise(() => appendFile(`${folder}/f1`, "more"));
        yield* list.next(1, "1 second", sized("f1", 5));
        yield* Effect.promise(() => writeFile(`${folder}/g`, ""));
        yield* list.next(1, "1 second", (listing) => names(listing).includes("g"));
        yield* Effect.promise(() => rm(`${folder}/f0`));
        const last = yield* list.next(1, "1 second", (listing) => !names(listing).includes("f0"));
        expect(names(last)).toStrictEqual(["f1", "f2", "g", "link", "sub"]);
      }),
    ),
);

it.live(
  "goes on listing when its folder is deleted, empty, and when it is created again or replaced by another",
  () =>
    withFilesUi(({ dir }) =>
      Effect.gen(function* () {
        const folder = `${dir}/d`;
        yield* filesIn(folder, 2);
        const list = yield* listed(folder);
        yield* list.next(0, "1 second", () => true);
        yield* Effect.promise(() => rm(folder, { recursive: true }));
        yield* list.next(1, "1 second", (listing) => listing.entries.length === 0);
        yield* filesIn(folder, 4, "n");
        yield* list.next(1, "1 second", (listing) => listing.entries.length === 4);
        yield* filesIn(`${dir}/other`, 1, "o");
        yield* Effect.promise(async () => {
          await rename(folder, `${dir}/away`);
          await rename(`${dir}/other`, folder);
        });
        yield* list.next(1, "1 second", (listing) => names(listing).join() === "o0");
        yield* Effect.promise(() => appendFile(`${folder}/o0`, "xx"));
        yield* list.next(1, "1 second", sized("o0", 3));
      }),
    ),
);

it.live("fails for a relative path, a file and a missing folder", () =>
  withFilesUi(({ dir }) =>
    Effect.gen(function* () {
      yield* Effect.promise(() => writeFile(`${dir}/file`, "x"));
      for (const path of ["a/b", `${dir}/file`, `${dir}/none`]) {
        const list = yield* listed(path);
        yield* Effect.sleep("100 millis");
        expect(list.items).toStrictEqual([]);
        expect(list.failures.length).toBe(1);
      }
    }),
  ),
);
