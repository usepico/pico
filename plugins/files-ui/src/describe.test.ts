// @effect-diagnostics nodeBuiltinImport:off
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { chmod, mkdir, symlink, writeFile } from "node:fs/promises";
import { drawn, plain } from "@usepico/images/testing";
import { watched, withFilesUi } from "../test/files-ui.ts";

const first = (path: string) =>
  Effect.gen(function* () {
    const watch = yield* watched(path);
    return yield* watch.next(0, "1 second", () => true);
  });

it.live("reads ~/ from the daemon's home, and says a relative path is unreadable", () =>
  withFilesUi(({ home }) =>
    Effect.gen(function* () {
      yield* Effect.promise(() => writeFile(`${home}/x`, "hi\n"));
      expect(yield* first("~/x")).toMatchObject({
        _tag: "Found",
        file: { path: `${home}/x`, size: 3, content: "text" },
      });
      expect(yield* first("x/y")).toStrictEqual({
        _tag: "Unreadable",
        reason: "it is a relative path; give an absolute path or one starting with ~/",
      });
    }),
  ),
);

it.live(
  "tells an image, a binary file, a folder, a link to a folder, a dangling link and a file it may not read",
  () =>
    withFilesUi(({ dir }) =>
      Effect.gen(function* () {
        const png = yield* drawn(plain(1, 1));
        yield* Effect.promise(async () => {
          await writeFile(`${dir}/p.png`, png);
          await writeFile(`${dir}/b.bin`, new Uint8Array([104, 105, 0, 33]));
          await mkdir(`${dir}/d`);
          await symlink(`${dir}/d`, `${dir}/to-d`);
          await symlink(`${dir}/none`, `${dir}/dangling`);
          await writeFile(`${dir}/locked`, "secret");
          await chmod(`${dir}/locked`, 0o000);
        });
        expect(yield* first(`${dir}/p.png`)).toMatchObject({
          file: { kind: "file", size: png.length, content: "image" },
        });
        expect(yield* first(`${dir}/b.bin`)).toMatchObject({
          file: { size: 4, content: "binary" },
        });
        expect(yield* first(`${dir}/to-d`)).toStrictEqual({
          _tag: "Found",
          file: { kind: "directory", path: `${dir}/to-d` },
        });
        expect(yield* first(`${dir}/dangling`)).toStrictEqual({ _tag: "Missing" });
        expect(yield* first(`${dir}/locked`)).toStrictEqual({
          _tag: "Unreadable",
          reason: "permission denied",
        });
      }),
    ),
);

it.live("answers a named pipe at once instead of waiting for a writer", () =>
  withFilesUi(({ dir }) =>
    Effect.gen(function* () {
      Bun.spawnSync(["mkfifo", `${dir}/pipe`]);
      expect(yield* first(`${dir}/pipe`)).toMatchObject({ _tag: "Unreadable" });
    }),
  ),
);
