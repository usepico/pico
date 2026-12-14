import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import {
  exists,
  finished,
  shown,
  spawned,
  tempDir,
  usageErrors,
  writeFile,
} from "../test/runtime-process.ts";

const repo = `${import.meta.dirname}/../../..`;

const git = (root: string, ...args: ReadonlyArray<string>) =>
  Bun.spawnSync(["git", "-c", "user.name=Ada", "-c", "user.email=ada@example.com", ...args], {
    cwd: root,
  })
    .stdout.toString()
    .trim();

// GIT_DIR and GIT_WORK_TREE point the build's git at another checkout, so a test picks the commit and
// the changes the build sees while it compiles this repo's code.
const built = (root: string, outfile: string, checkout?: string) =>
  Effect.map(
    finished({
      runtime: [process.execPath, `${repo}/scripts/build-runtime.ts`],
      args: ["--outfile", outfile],
      root,
      env: checkout === undefined ? {} : { GIT_DIR: `${checkout}/.git`, GIT_WORK_TREE: checkout },
    }),
    (build) => {
      expect(build.code).toBe(0);
      return [outfile];
    },
  );

const report = [
  expect.stringMatching(/^@pico\/plugin-loop +pico\/loop +on$/u),
  expect.stringMatching(/^@pico\/plugin-models +pico\/models +on$/u),
  expect.stringMatching(/^@pico\/plugin-server +pico\/server +on$/u),
  expect.stringMatching(/^@pico\/plugin-tools +pico\/tools +on$/u),
  expect.stringMatching(/^@pico\/plugin-transcript +pico\/transcript +on$/u),
  "pico-daemon ready",
  "",
];

describe("the compiled pico-runtime", () => {
  it.live(
    "prints the 12-character commit it was built from, with -dirty when the checkout has an untracked file that git status hides, and makes no home",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const checkout = `${root}/checkout`;
        yield* writeFile(`${checkout}/a.txt`, "a\n");
        git(checkout, "init", "--quiet");
        git(checkout, "add", "a.txt");
        git(checkout, "commit", "--quiet", "-m", "a");
        const commit = git(checkout, "rev-parse", "HEAD").slice(0, 12);
        expect(commit).toMatch(/^[0-9a-f]{12}$/u);
        const version = ["--home", `${root}/home`, "version"];

        const clean = yield* built(root, `${root}/clean/pico-runtime`, checkout);
        expect(yield* finished({ runtime: clean, args: version, root })).toEqual({
          code: 0,
          stdout: `${commit}\n`,
          stderr: "",
        });

        git(checkout, "config", "status.showUntrackedFiles", "no");
        yield* writeFile(`${checkout}/b.txt`, "b\n");
        const dirty = yield* built(root, `${root}/dirty/pico-runtime`, checkout);
        expect(yield* finished({ runtime: dirty, args: version, root })).toEqual({
          code: 0,
          stdout: `${commit}-dirty\n`,
          stderr: "",
        });
        expect(yield* exists(`${root}/home`)).toBe(false);
      }),
    120_000,
  );

  it.live(
    "runs like the source entry: help ignores a .env and a bunfig.toml in its working directory, usage errors exit 64, the daemon boots on --home before or after the subcommand, a held home exits 75, a bad pico.toml exits 78, and SIGTERM or SIGINT exits 0",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const runtime = yield* built(root, `${root}/pico-runtime`);

        const cwd = `${root}/cwd`;
        yield* writeFile(`${cwd}/.env`, "FORCE_COLOR=1\n");
        yield* writeFile(`${cwd}/bunfig.toml`, 'preload = ["./preload.ts"]\n');
        yield* writeFile(`${cwd}/preload.ts`, 'console.log("preloaded");\n');
        const help = yield* finished({ runtime, args: ["--help"], root: cwd });
        expect(shown(help)).toEqual({ code: 0, helps: 1, stderr: "" });
        expect(help.stdout).not.toContain("preloaded");
        expect(help.stdout).not.toContain("\u001b[");

        const env = { PICO_HOME: `${root}/env-home` };
        for (const [args, error] of usageErrors(root))
          expect({ args, ...shown(yield* finished({ runtime, args, root, env })) }).toEqual({
            args,
            code: 64,
            helps: 1,
            stderr: expect.stringContaining(error),
          });
        expect(yield* exists(`${root}/env-home`)).toBe(false);
        expect(yield* exists(`${root}/.pico-next`)).toBe(false);

        const home = `${root}/home`;
        const first = yield* spawned({ runtime, args: ["--home", home, "daemon"], root });
        yield* first.ready;
        expect(first.stdout().split("\n")).toEqual(report);
        expect(yield* exists(`${home}/state/daemon.lock`)).toBe(true);
        expect(yield* finished({ runtime, args: ["daemon", "--home", home], root })).toEqual({
          code: 75,
          stdout: "",
          stderr: `pico-daemon: another daemon holds ${home}\n`,
        });
        yield* first.signal("SIGTERM");
        expect(yield* first.exited).toBe(0);

        const second = yield* spawned({ runtime, args: ["daemon", "--home", home], root });
        yield* second.ready;
        expect(second.stdout().split("\n")).toEqual(report);
        yield* second.signal("SIGINT");
        expect(yield* second.exited).toBe(0);

        const broken = `${root}/broken`;
        yield* writeFile(`${broken}/user/pico.toml`, "[plugins\n");
        expect(yield* finished({ runtime, args: ["--home", broken, "daemon"], root })).toEqual({
          code: 78,
          stdout: "",
          stderr: expect.stringMatching(
            new RegExp(
              `^pico-daemon: ${RegExp.escape(`${broken}/user/pico.toml`)}: [^\\n]+\\n$`,
              "u",
            ),
          ),
        });
      }),
    120_000,
  );
});
