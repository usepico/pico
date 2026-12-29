// @effect-diagnostics nodeBuiltinImport:off
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { appendFile, chmod, mkdir, rename, rm, symlink, writeFile } from "node:fs/promises";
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
          file: { kind: "file", path, size: 14, mtime: expect.any(Number), content: "text" },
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
        const before = watch.items.length;
        yield* Effect.promise(() => chmod(path, 0o600));
        yield* Effect.sleep("700 millis");
        expect(watch.items.length).toBe(before);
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
