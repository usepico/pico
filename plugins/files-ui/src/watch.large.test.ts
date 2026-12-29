// @effect-diagnostics nodeBuiltinImport:off
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { appendFile, chmod, rename, rm, writeFile } from "node:fs/promises";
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
