import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { exists, finished, shown, tempDir, usageErrors } from "../test/runtime-process.ts";

describe("pico-runtime", () => {
  it.live(
    "prints the help, which lists --help and --home as its only flags, and exits 0 on --help, before or after a subcommand, without --home",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        for (const args of [
          ["--help"],
          ["daemon", "--help"],
          ["-h", "version"],
          ["update", "--help"],
          ["restart", "--help"],
          ["pair", "--help"],
          ["plugins", "--help"],
          ["plugins", "check", "--help"],
          ["plugins", "install", "--help"],
        ]) {
          const run = yield* finished({ args, root });
          expect(shown(run)).toEqual({ code: 0, helps: 1, stderr: "" });
          expect(run.stdout).toContain("--home");
        }
        const top = yield* finished({ args: ["--help"], root });
        expect([...top.stdout.matchAll(/^ +(--[\w-]+)/gmu)].map(([, flag]) => flag)).toEqual([
          "--help",
          "--home",
        ]);
        expect((yield* finished({ args: ["restart", "--help"], root })).stdout).not.toContain(
          "handed-over",
        );
        expect(top.stdout).toContain("usepico <subcommand>");
        expect(top.stdout).not.toContain("pico-runtime");
        expect(top.stdout).toMatch(/^ +daemon +\S/mu);
        expect(top.stdout).toMatch(/^ +version +\S/mu);
        expect(top.stdout).toMatch(/^ +plugins +\S/mu);
        expect(top.stdout).toMatch(/^ +pair +Print the QR code and link \S/mu);
        const plugins = yield* finished({ args: ["plugins", "--help"], root });
        expect(plugins.stdout).toMatch(/^ +check +\S/mu);
        expect(plugins.stdout).toMatch(/^ +install +\S/mu);
      }),
    60_000,
  );

  it.live(
    "exits 64 on a usage error, even beside --help, prints the help once and names the error on stderr, and makes no home, whatever PICO_HOME says",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/home`;
        const env = { PICO_HOME: `${root}/env-home` };
        for (const [args, error] of usageErrors(root))
          expect({ args, ...shown(yield* finished({ args, root, env })) }).toEqual({
            args,
            code: 64,
            helps: 1,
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
