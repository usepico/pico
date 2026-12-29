import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { ImagesApi } from "@usepico/images/api";
import { drawn, plain } from "@usepico/images/testing";
import { Actions } from "@usepico/kernel-api";
import { failureOf, readAny, tempDir, withFiles } from "../test/files-tools.ts";

// The writer stays open until the scope closes, so opening the FIFO to read it returns at once.
const pngPipe = (path: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    Bun.spawnSync(["mkfifo", path]);
    const writer = yield* fs.open(path, { flag: "r+" });
    yield* writer.writeAll(yield* drawn(plain(8, 6)));
  }).pipe(Effect.provide(BunFileSystem.layer));

describe("a FIFO", () => {
  it.effect(
    "is refused by pico/files-tools/read and is no image to pico/images/read-file, though a PNG waits in it",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const path = `${dir}/shot.png`;
        yield* pngPipe(path);
        const { result } = yield* withFiles(
          dir,
          Effect.gen(function* () {
            const image = yield* Actions.call(ImagesApi.actions["read-file"], { path, raw: false });
            // /dev/null comes first: before the device check, reading the FIFO never ends.
            const refused = yield* Effect.forEach(["/dev/null", path], (each) =>
              failureOf(readAny({ path: each })),
            );
            return { image, refused };
          }),
        );
        expect(result).toStrictEqual({
          image: null,
          refused: ["/dev/null", path].map(
            (each) => `${each} is not a regular file: it is a device, a FIFO or a socket.`,
          ),
        });
      }).pipe(Effect.scoped),
  );
});
