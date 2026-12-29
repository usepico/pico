// @effect-diagnostics nodeBuiltinImport:off
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { appendFile, mkdir, readdir, stat, writeFile } from "node:fs/promises";
import { listed, withFilesUi } from "../test/files-ui.ts";

const disk = async (folder: string) =>
  Object.fromEntries(
    await Promise.all(
      (await readdir(folder)).map(async (name) => [name, (await stat(`${folder}/${name}`)).size]),
    ),
  );

it.live(
  "ends a burst of 1000 files created and edited in an open folder on the list the disk holds, in at most 4 updates a second",
  () =>
    withFilesUi(({ dir }) =>
      Effect.gen(function* () {
        const folder = `${dir}/d`;
        yield* Effect.promise(async () => {
          await mkdir(folder);
          for (let at = 0; at < 100; at++) await writeFile(`${folder}/old${at}`, "x");
        });
        const list = yield* listed(folder);
        yield* list.next(0, "1 second", () => true);
        const started = Date.now();
        yield* Effect.promise(async () => {
          for (let at = 0; at < 1000; at += 50)
            await Promise.all(
              Array.from({ length: 50 }, (_, index) =>
                writeFile(`${folder}/new${at + index}`, "a"),
              ),
            );
          for (let at = 0; at < 1000; at += 50)
            await Promise.all(
              Array.from({ length: 50 }, (_, index) =>
                appendFile(`${folder}/new${at + index}`, "bb"),
              ),
            );
        });
        const ended = Date.now();
        const expected = yield* Effect.promise(() => disk(folder));
        expect(Object.keys(expected).length).toBe(1100);
        const final = yield* list.next(
          0,
          "6 seconds",
          ({ entries }) =>
            entries.length === 1100 && entries.every(({ name, size }) => expected[name] === size),
        );
        expect(final.truncated).toBe(false);
        const seconds = (Date.now() - started) / 1000;
        expect(list.items.length - 1).toBeLessThanOrEqual(Math.ceil(seconds * 4) + 1);
        expect(ended).toBeGreaterThan(started);
      }),
    ),
);
