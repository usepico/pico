import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { exists, finished, tempDir } from "../test/runtime-process.ts";

describe("pico-runtime", () => {
  it.live(
    "prints the help and exits 0 on --help, before or after a subcommand, without --home",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        for (const args of [["--help"], ["daemon", "--help"], ["-h", "version"]]) {
          const run = yield* finished({ args, root });
          expect(run).toEqual({ code: 0, stdout: expect.stringContaining("--home"), stderr: "" });
        }
        const top = yield* finished({ args: ["--help"], root });
        expect(top.stdout).toMatch(/^ +daemon +\S/mu);
        expect(top.stdout).toMatch(/^ +version +\S/mu);
      }),
    60_000,
  );

  it.live(
    "exits 64 on a usage error, names the error on stderr, and makes no home, whatever PICO_HOME says",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/home`;
        const env = { PICO_HOME: `${root}/env-home` };
        const cases = [
          [["daemon"], "Missing required flag: --home"],
          [["version"], "Missing required flag: --home"],
          [[], "Missing required flag: --home"],
          [["--home"], "Missing value for flag --home"],
          [["version", "--home", ""], "Missing value for flag --home"],
          [["--home", home, "--home", `${root}/other`, "daemon"], "Expected: at most 1 value"],
          [["--home", home, "bogus"], 'Unknown subcommand "bogus"'],
          [["--home", home, "daemon", "--nope"], "Unrecognized flag: --nope"],
          [["--home", home, "daemon", "extra"], 'Unexpected positional argument: "extra"'],
          [["--home", home, "--version"], "Unrecognized flag: --version"],
          [["--home", home], ""],
        ] as const;
        for (const [args, error] of cases)
          expect({ args, ...(yield* finished({ args, root, env })) }).toEqual({
            args,
            code: 64,
            stdout: expect.stringContaining("USAGE"),
            stderr: expect.stringContaining(error),
          });
        expect(yield* exists(home)).toBe(false);
        expect(yield* exists(`${root}/env-home`)).toBe(false);
        expect(yield* exists(`${root}/.pico-next`)).toBe(false);
      }),
    60_000,
  );

  it.live(
    "prints dev as its version when it runs from source, and makes no home",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        expect(yield* finished({ args: ["--home", `${root}/home`, "version"], root })).toEqual({
          code: 0,
          stdout: "dev\n",
          stderr: "",
        });
        expect(yield* exists(`${root}/home`)).toBe(false);
      }),
    60_000,
  );
});
