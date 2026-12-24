import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { drawn, plain } from "@usepico/images/testing";
import { replied, tempDir, withReplies, writeBytes } from "../test/images.ts";

it.effect("a FIFO a reply names as an image stays a link, though a PNG waits in it", () =>
  Effect.gen(function* () {
    const dir = yield* tempDir;
    const png = yield* drawn(plain(8, 6));
    yield* writeBytes(`${dir}/shot.png`, png);
    Bun.spawnSync(["mkfifo", `${dir}/pipe.png`]);
    // The writer stays open until the scope closes, so opening the FIFO to read it returns at once.
    const fs = yield* Effect.provide(FileSystem.FileSystem, BunFileSystem.layer);
    const writer = yield* fs.open(`${dir}/pipe.png`, { flag: "r+" });
    yield* writer.writeAll(png);
    const { images } = yield* withReplies(dir, (models) =>
      replied(models, dir, "![](pipe.png) ![](shot.png)"),
    );
    expect(images?.map(({ path }) => path)).toStrictEqual(["shot.png"]);
  }).pipe(Effect.scoped),
);
