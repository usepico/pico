// @effect-diagnostics nodeBuiltinImport:off
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import {
  appendFile,
  chmod,
  mkdir,
  rename,
  rm,
  stat,
  symlink,
  utimes,
  writeFile,
} from "node:fs/promises";
import type { FileState } from "@usepico/files-ui/api";
import { watched, withFilesUi } from "../test/files-ui.ts";

const found = (size: number) => (item: FileState) =>
  item._tag === "Found" && item.file.kind === "file" && item.file.size === size;

it.live(
  "follows a file through an append, a replacement by rename, a delete and a re-creation",
  () =>
    withFilesUi(({ dir }) =>
      Effect.gen(function* () {
        const path = `${dir}/a.txt`;
        yield* Effect.promise(() => writeFile(path, "one\ntwo\nthree\n"));
        const watch = yield* watched(path);
        const first = yield* watch.next(0, "1 second", () => true);
        expect(first).toStrictEqual({
          _tag: "Found",
          file: {
            kind: "file",
            path,
            size: 14,
            mtime: expect.any(Number),
            version: expect.any(String),
            content: "text",
          },
        });
        yield* Effect.promise(() => appendFile(path, "four\n"));
        yield* watch.next(1, "1 second", found(19));
        yield* Effect.promise(async () => {
          await writeFile(`${path}.new`, "replaced\n");
          await rename(`${path}.new`, path);
        });
        yield* watch.next(2, "1 second", found(9));
        yield* Effect.promise(() => rm(path));
        yield* watch.next(3, "1 second", (item) => item._tag === "Missing");
        yield* Effect.promise(() => writeFile(path, "back\n"));
        yield* watch.next(4, "1 second", found(5));
        yield* Effect.promise(() => chmod(path, 0o000));
        yield* watch.next(5, "1 second", (item) => item._tag === "Unreadable");
        expect(watch.failures).toStrictEqual([]);
      }),
    ),
);

it.live(
  "follows a file whose folder is replaced by another, and a link when its target changes",
  () =>
    withFilesUi(({ dir }) =>
      Effect.gen(function* () {
        yield* Effect.promise(async () => {
          await mkdir(`${dir}/d/sub`, { recursive: true });
          await writeFile(`${dir}/d/sub/f.txt`, "one");
          await writeFile(`${dir}/target.txt`, "12345");
          await symlink(`${dir}/target.txt`, `${dir}/d/link.txt`);
        });
        const file = yield* watched(`${dir}/d/sub/f.txt`);
        const link = yield* watched(`${dir}/d/link.txt`);
        yield* file.next(0, "1 second", found(3));
        yield* link.next(0, "1 second", found(5));
        yield* Effect.promise(async () => {
          await mkdir(`${dir}/other`);
          await writeFile(`${dir}/other/f.txt`, "seven77");
          await rename(`${dir}/d/sub`, `${dir}/old`);
          await rename(`${dir}/other`, `${dir}/d/sub`);
          await appendFile(`${dir}/target.txt`, "6");
        });
        yield* file.next(1, "1 second", found(7));
        yield* link.next(1, "1 second", found(6));
      }),
    ),
);

it.live("follows a link when the file it points to changes", () =>
  withFilesUi(({ dir }) =>
    Effect.gen(function* () {
      yield* Effect.promise(async () => {
        await mkdir(`${dir}/d`);
        await writeFile(`${dir}/target.txt`, "12345");
        await symlink(`${dir}/target.txt`, `${dir}/d/link.txt`);
      });
      const link = yield* watched(`${dir}/d/link.txt`);
      yield* link.next(0, "1 second", found(5));
      yield* Effect.promise(() => appendFile(`${dir}/target.txt`, "6"));
      yield* link.next(1, "1 second", found(6));
    }),
  ),
);

it.live("sees a file replaced by one of the same size and mtime, in place or by rename", () =>
  withFilesUi(({ dir }) =>
    Effect.gen(function* () {
      const path = `${dir}/a.txt`;
      const kept = new Date(1_700_000_000_000);
      const content = (text: string) => (item: FileState) =>
        item._tag === "Found" && item.file.kind === "file" && item.file.content === text;
      yield* Effect.promise(async () => {
        await writeFile(path, "aaaa");
        await utimes(path, kept, kept);
      });
      const watch = yield* watched(path);
      const first = yield* watch.next(0, "1 second", () => true);
      yield* Effect.promise(async () => {
        await writeFile(path, "bbbb");
        await utimes(path, kept, kept);
      });
      const inPlace = yield* watch.next(1, "1 second", () => true);
      yield* Effect.promise(async () => {
        await writeFile(`${path}.new`, "cccc");
        await utimes(`${path}.new`, kept, kept);
        await rename(`${path}.new`, path);
      });
      const renamed = yield* watch.next(2, "1 second", () => true);
      const sizes = yield* Effect.promise(async () => (await stat(path)).size);
      expect([
        sizes,
        new Set([first, inPlace, renamed].map((item) => JSON.stringify(item))).size,
      ]).toStrictEqual([4, 3]);
      expect(content("text")(renamed)).toBe(true);
    }),
  ),
);

it.live("turns a dangling link to a file when the folder it points into appears", () =>
  withFilesUi(({ dir }) =>
    Effect.gen(function* () {
      yield* Effect.promise(async () => {
        await mkdir(`${dir}/a`);
        await mkdir(`${dir}/other`);
        await symlink(`${dir}/other/later/deeper/t.txt`, `${dir}/a/link`);
      });
      const link = yield* watched(`${dir}/a/link`);
      yield* link.next(0, "1 second", (item) => item._tag === "Missing");
      yield* Effect.promise(async () => {
        await mkdir(`${dir}/other/later/deeper`, { recursive: true });
        await writeFile(`${dir}/other/later/deeper/t.txt`, "abc");
      });
      yield* link.next(1, "1 second", found(3));
    }),
  ),
);

it.live("follows a chain of links when a middle link is pointed at another file", () =>
  withFilesUi(({ dir }) =>
    Effect.gen(function* () {
      yield* Effect.promise(async () => {
        for (const folder of ["l", "m", "x", "y"]) await mkdir(`${dir}/${folder}`);
        await writeFile(`${dir}/x/a`, "12");
        await writeFile(`${dir}/y/b`, "1234");
        await symlink(`${dir}/x/a`, `${dir}/m/middle`);
        await symlink(`${dir}/m/middle`, `${dir}/l/link`);
      });
      const link = yield* watched(`${dir}/l/link`);
      yield* link.next(0, "1 second", found(2));
      yield* Effect.promise(async () => {
        await symlink(`${dir}/y/b`, `${dir}/m/tmp`);
        await rename(`${dir}/m/tmp`, `${dir}/m/middle`);
      });
      yield* link.next(1, "1 second", found(4));
      yield* Effect.promise(() => appendFile(`${dir}/y/b`, "5"));
      yield* link.next(2, "1 second", found(5));
    }),
  ),
);

it.live("follows a file reached through a link to a folder when that folder is replaced", () =>
  withFilesUi(({ dir }) =>
    Effect.gen(function* () {
      yield* Effect.promise(async () => {
        await mkdir(`${dir}/real/d`, { recursive: true });
        await writeFile(`${dir}/real/d/f`, "one");
        await symlink(`${dir}/real/d`, `${dir}/via`);
      });
      const file = yield* watched(`${dir}/via/f`);
      yield* file.next(0, "1 second", found(3));
      yield* Effect.promise(async () => {
        await mkdir(`${dir}/other`);
        await writeFile(`${dir}/other/f`, "seven77");
        await rename(`${dir}/real/d`, `${dir}/old`);
        await rename(`${dir}/other`, `${dir}/real/d`);
      });
      yield* file.next(1, "1 second", found(7));
      yield* Effect.promise(() => appendFile(`${dir}/real/d/f`, "8"));
      yield* file.next(2, "1 second", found(8));
    }),
  ),
);
