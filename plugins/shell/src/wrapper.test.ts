import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import { unixLaunch } from "@pico/plugin-shell/unix";
import { fileText, tempDir } from "../test/shell.ts";

// Runs the wrapper on dir, as pico/shell does, and waits until it is gone.
const wrapped = (dir: string, command: string) =>
  Effect.promise(
    () =>
      Bun.spawn(unixLaunch(dir, 30, command), {
        detached: true,
        stdio: ["ignore", "ignore", "ignore"],
      }).exited,
  );

describe("the wrapper", () => {
  it.live(
    "writes how its command ended to the exit file, and leaves an exit file already there as it is",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const fresh = yield* tempDir;
        const taken = yield* tempDir;
        yield* fs.writeFileString(`${taken}/exit`, "killed cancelled\n");
        yield* wrapped(fresh, "exit 3");
        yield* wrapped(taken, "exit 3");
        expect(yield* fileText(`${fresh}/exit`)).toBe("exited 3\n");
        expect(yield* fileText(`${taken}/exit`)).toBe("killed cancelled\n");
        expect((yield* fs.readDirectory(taken)).toSorted()).toStrictEqual(["exit", "out", "pid"]);
      }).pipe(Effect.scoped, Effect.provide(BunFileSystem.layer)),
  );
});
