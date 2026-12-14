import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { exists, finished, spawned, tempDir, writeFile } from "../test/runtime-process.ts";

const repo = `${import.meta.dirname}/../../..`;

const headCommit = () =>
  Bun.spawnSync(["git", "rev-parse", "HEAD"], { cwd: repo }).stdout.toString().trim();

describe("the compiled pico-runtime", () => {
  it.live(
    "builds into one executable that prints the commit it was built from, ignores a .env and a bunfig.toml in its working directory, and boots a daemon to ready that exits 0 on SIGTERM",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const runtime = [`${root}/pico-runtime`];
        const build = yield* finished({
          runtime: [process.execPath, `${repo}/scripts/build-runtime.ts`],
          args: ["--outfile", `${root}/pico-runtime`],
          root,
        });
        expect(build.code).toBe(0);

        const cwd = `${root}/cwd`;
        yield* writeFile(`${cwd}/.env`, "FORCE_COLOR=1\n");
        yield* writeFile(`${cwd}/bunfig.toml`, 'preload = ["./preload.ts"]\n');
        yield* writeFile(`${cwd}/preload.ts`, 'console.log("preloaded");\n');
        const version = yield* finished({
          runtime,
          args: ["--home", `${root}/home`, "version"],
          root: cwd,
        });
        expect(version).toEqual({
          code: 0,
          stdout: expect.stringMatching(
            new RegExp(`^${headCommit().slice(0, 12)}(?:-dirty)?\\n$`, "u"),
          ),
          stderr: "",
        });
        expect(yield* exists(`${root}/home`)).toBe(false);
        const help = yield* finished({ runtime, args: ["--help"], root: cwd });
        expect(help).toEqual({ code: 0, stdout: expect.stringContaining("--home"), stderr: "" });
        expect(help.stdout).not.toContain("\u001b[");

        const daemon = yield* spawned({
          runtime,
          args: ["--home", `${root}/home`, "daemon"],
          root,
        });
        yield* daemon.ready;
        expect(daemon.stdout().split("\n")).toEqual([
          expect.stringMatching(/^@pico\/plugin-loop +pico\/loop +on$/u),
          expect.stringMatching(/^@pico\/plugin-models +pico\/models +on$/u),
          expect.stringMatching(/^@pico\/plugin-server +pico\/server +on$/u),
          expect.stringMatching(/^@pico\/plugin-tools +pico\/tools +on$/u),
          expect.stringMatching(/^@pico\/plugin-transcript +pico\/transcript +on$/u),
          "pico-daemon ready",
          "",
        ]);
        yield* daemon.signal("SIGTERM");
        expect(yield* daemon.exited).toBe(0);
      }),
    120_000,
  );
});
