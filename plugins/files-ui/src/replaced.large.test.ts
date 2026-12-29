// @effect-diagnostics nodeBuiltinImport:off
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { appendFile, mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { listed, watched, withFilesUi } from "../test/files-ui.ts";

const outsideTmp = Effect.acquireRelease(
  Effect.promise(() => mkdtemp(join(homedir(), ".files-ui-test-"))),
  (folder) => Effect.promise(() => rm(folder, { recursive: true, force: true })),
);

const recreate = (folder: string, file: string) =>
  Effect.promise(async () => {
    const before = (await stat(folder)).ino;
    await rm(folder, { recursive: true });
    await mkdir(folder);
    await writeFile(`${folder}/${file}`, "");
    return (await stat(folder)).ino === before;
  });

it.live(
  "follows a folder removed and made again within one batch, on a disk that may give the new folder the old inode number",
  () =>
    withFilesUi(() =>
      Effect.gen(function* () {
        const root = yield* outsideTmp;
        const folder = `${root}/dist`;
        yield* Effect.promise(() => mkdir(folder));
        yield* Effect.promise(() => writeFile(`${folder}/a`, "x"));
        const list = yield* listed(folder);
        const file = yield* watched(`${folder}/a`);
        yield* list.next(0, "3 seconds", () => true);
        yield* file.next(0, "3 seconds", () => true);
        let reused = 0;
        for (let round = 0; round < 6; round++) {
          const name = `n${round}`;
          if (yield* recreate(folder, name)) reused++;
          yield* list.next(
            list.items.length,
            "5 seconds",
            ({ entries }) => entries.map((entry) => entry.name).join() === name,
          );
          yield* Effect.promise(() => appendFile(`${folder}/${name}`, "abc"));
          yield* list.next(list.items.length, "5 seconds", ({ entries }) => entries[0]?.size === 3);
          yield* Effect.promise(() => writeFile(`${folder}/a`, "x".repeat(round + 2)));
          yield* file.next(
            file.items.length,
            "5 seconds",
            (item) =>
              item._tag === "Found" && item.file.kind === "file" && item.file.size === round + 2,
          );
        }
        yield* Effect.sync(() =>
          console.warn(`inode number reused in ${reused} of 6 rounds on ${folder}`),
        );
        expect(file.failures).toStrictEqual([]);
      }),
    ),
  60_000,
);
