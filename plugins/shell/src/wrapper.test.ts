import { describe, expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import { unixLaunch } from "@usepico/shell/unix";
import {
  fileExists,
  fileText,
  groupEnded,
  groupPids,
  killedAtEnd,
  modified,
  tempDir,
} from "../test/shell.ts";

const groupOf = (dir: string) =>
  Effect.gen(function* () {
    if (!(yield* fileExists(`${dir}/pid`))) return [];
    return yield* groupPids(Number((yield* fileText(`${dir}/pid`)).trim()));
  });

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

  it.live(
    "kills its command's process group at the timeout and records it, even when the wrapper alone was killed or is suspended",
    () =>
      Effect.gen(function* () {
        const started = yield* Effect.forEach(["SIGKILL", "SIGSTOP"] as const, (signal) =>
          Effect.gen(function* () {
            const dir = yield* tempDir;
            yield* killedAtEnd(dir);
            const { pid } = Bun.spawn(unixLaunch(dir, 2, "sleep 100 & sleep 100"), {
              detached: true,
              stdio: ["ignore", "ignore", "ignore"],
            });
            while ((yield* groupOf(dir)).length < 4) yield* Effect.sleep("20 millis");
            process.kill(pid, signal);
            return { dir, pid };
          }),
        );
        // From the pid file, which the wrapper writes before it starts its timer: 2 s of timeout and
        // 5 s of grace, plus 3 s for the timer's processes and this poll on a loaded machine.
        for (const { dir, pid } of started) {
          yield* groupEnded(pid);
          const gone = (yield* Clock.currentTimeMillis) - (yield* modified(`${dir}/pid`));
          expect(gone).toBeGreaterThanOrEqual(7_000);
          expect(gone).toBeLessThan(10_000);
        }
        expect(yield* Effect.forEach(started, ({ dir }) => fileText(`${dir}/exit`))).toStrictEqual([
          "timeout 2\n",
          "timeout 2\n",
        ]);
      }).pipe(Effect.scoped, Effect.provide(BunFileSystem.layer)),
    15_000,
  );
});
