import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { built, launchLog, ownsHome, pico, withoutPids } from "../test/lifecycle-process.ts";
import { runtimeOf, sharedRelease } from "../test/release.ts";
import { exists, removed, spawned, tempDir } from "../test/runtime-process.ts";
import { bare, type Folder } from "../test/user-plugins.ts";
import { writeFile } from "../test/runtime-process.ts";

const shared = sharedRelease();

// Staging moves a release into the home, so each test works on its own copy.
const release = (root: string) => {
  const copy = `${root}/release`;
  const made = Bun.spawnSync(["cp", "-R", shared(), copy]);
  if (made.exitCode !== 0) throw new Error(`cp failed: ${made.stderr.toString()}`);
  return copy;
};

// A release under the real pico-launcher, so that a daemon the launcher starts again is the daemon
// that the user's pico runs.
const home = Effect.gen(function* () {
  const root = yield* tempDir;
  const binaries = yield* built;
  const home = `${root}/home`;
  yield* ownsHome(home);
  const stage = Bun.spawnSync([binaries.launcher, "stage", "--home", home, release(root)]);
  if (stage.exitCode !== 0) throw new Error(`stage failed: ${stage.stderr.toString()}`);
  const status = () =>
    JSON.parse(Bun.spawnSync([binaries.launcher, "status", "--home", home]).stdout.toString()) as {
      readonly launcher: {
        readonly daemon: { readonly pid: number; readonly ready: boolean } | null;
      } | null;
    };
  const run = (...args: ReadonlyArray<string>) =>
    Effect.map(pico(binaries, root, ["--home", home, ...args]), (result) => ({
      code: result.code,
      stdout: withoutPids(result.stdout, home),
    }));
  const folder = (name: string, files: Folder) =>
    Effect.forEach(Object.entries(files), ([path, text]) =>
      writeFile(`${home}/user/plugins/${name}/${path}`, text),
    );
  // Stages another version of the release, which the launcher runs on trial at its next start.
  const stageVersion = (version: string) =>
    Effect.gen(function* () {
      const copy = `${root}/release-${version}`;
      const made = Bun.spawnSync(["cp", "-R", shared(), copy]);
      if (made.exitCode !== 0) throw new Error(`cp failed: ${made.stderr.toString()}`);
      yield* writeFile(`${copy}/release.json`, `{"version":"${version}"}\n`);
      const staged = Bun.spawnSync([binaries.launcher, "stage", "--home", home, copy]);
      if (staged.exitCode !== 0) throw new Error(`stage failed: ${staged.stderr.toString()}`);
    });
  return { home, run, status, folder, stageVersion };
});

const offList = (stdout: string) =>
  stdout
    .split("\n")
    .slice(stdout.split("\n").findIndex((line) => line.startsWith("pico is running: ")) + 1);

describe("a user plugin that ends the daemon", () => {
  it.live(
    "as its module loads is off alone and named by usepico start, which exits 0, a restart without a fix has it off again and one after the fix has it on, and one that throws or rejects from a timer after pico is ready is off alone, named, after the launcher starts the daemon again by itself",
    () =>
      Effect.gen(function* () {
        const { home: dir, run, status, folder } = yield* home;
        yield* folder("good", bare("good"));
        yield* folder("exits", bare("exits", "process.exit(0);\n"));
        const started = yield* run("start");
        expect(started.code).toBe(0);
        expect(offList(started.stdout)).toEqual([
          "1 plugin is off:",
          expect.stringMatching(
            /^ {2}@me\/exits {2}its code called process\.exit\(0\) while its module was loading, at exits\/src\/index\.ts:1; fix it, then run usepico restart$/u,
          ),
          "",
        ]);
        expect((yield* launchLog(dir)).filter((line) => line.includes("restricted"))).toEqual([]);
        expect(offList((yield* run("restart")).stdout)).toEqual(offList(started.stdout));
        yield* removed(`${dir}/user/plugins/exits`, true);
        yield* folder("exits", bare("exits"));
        expect(offList((yield* run("restart")).stdout)).toEqual([""]);

        const later = (name: string, fail: string) =>
          bare(
            name,
            `import { existsSync } from "node:fs";
const timer = setInterval(() => {
  if (!existsSync("${dir}/go-${name}")) return;
  clearInterval(timer);
  ${fail}
}, 100);
`,
          );
        const replaced = (previous: number | undefined) =>
          Effect.gen(function* () {
            for (;;) {
              const daemon = status().launcher?.daemon;
              if (daemon?.ready === true && daemon.pid !== previous) return;
              yield* Effect.sleep("200 millis");
            }
          }).pipe(Effect.timeout("60 seconds"));

        yield* folder("timer", later("timer", 'throw new Error("boom");'));
        expect((yield* run("restart")).code).toBe(0);
        const old = status().launcher?.daemon?.pid;
        yield* writeFile(`${dir}/go-timer`, "");
        yield* replaced(old);
        expect(offList((yield* run("start")).stdout)).toEqual([
          "1 plugin is off:",
          expect.stringMatching(
            /^ {2}@me\/timer {2}it threw "boom" and nothing caught it, at timer\/src\/index\.ts:\d+; fix it, then run usepico restart$/u,
          ),
          "",
        ]);

        yield* removed(`${dir}/user/plugins/timer`, true);
        yield* folder("rejects", later("rejects", 'Promise.reject(new Error("nope"));'));
        expect((yield* run("restart")).code).toBe(0);
        const before = status().launcher?.daemon?.pid;
        yield* writeFile(`${dir}/go-rejects`, "");
        yield* replaced(before);
        expect(offList((yield* run("start")).stdout)).toEqual([
          "1 plugin is off:",
          expect.stringMatching(
            /^ {2}@me\/rejects {2}it rejected a promise with "nope" that nothing handled, at rejects\/src\/index\.ts:\d+; fix it, then run usepico restart$/u,
          ),
          "",
        ]);
      }).pipe(Effect.scoped),
    240_000,
  );
});

describe("a user plugin that ends the daemon of a version on trial", () => {
  it.live(
    "is off alone at the second normal start, with another user plugin on, and the trial is not started restricted",
    () =>
      Effect.gen(function* () {
        const { home: dir, run, folder, stageVersion } = yield* home;
        yield* folder("good", bare("good"));
        yield* folder("exits", bare("exits", "process.exit(0);\n"));
        yield* stageVersion("trial-2");
        const started = yield* run("start");

        expect(started.code).toBe(0);
        expect(offList(started.stdout)).toEqual([
          "1 plugin is off:",
          expect.stringMatching(/^ {2}@me\/exits {2}its code called process\.exit\(0\)/u),
          "",
        ]);
        const log = yield* launchLog(dir);
        expect(log.filter((line) => line.includes("event=spawn"))).toEqual([
          expect.stringContaining("version=trial-2"),
          expect.stringContaining("version=trial-2"),
        ]);
        expect(log.filter((line) => line.includes("restricted"))).toEqual([]);
      }).pipe(Effect.scoped),
    240_000,
  );
});

describe("a daemon that no launcher started", () => {
  it.live(
    "holds no record of a plugin that ends it, though PICO_LAUNCHER_PID names a live process: it exits with the plugin's own code",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const other = yield* Effect.acquireRelease(
          Effect.sync(() => Bun.spawn(["sleep", "60"])),
          (child) =>
            Effect.promise(() => {
              child.kill("SIGKILL");
              return child.exited;
            }),
        );
        const home = `${root}/home`;
        for (const [path, text] of Object.entries(bare("exits", "process.exit(0);\n")))
          yield* writeFile(`${home}/user/plugins/exits/${path}`, text);
        const daemon = yield* spawned({
          runtime: runtimeOf(release(root)),
          args: ["--home", home, "daemon"],
          root,
          stdin: "pipe",
          env: { PICO_LAUNCHER_PID: String(other.pid) },
        });
        expect(yield* daemon.exited).toBe(0);
        expect(yield* exists(`${home}/state/plugin-faults.json`)).toBe(false);
      }),
    60_000,
  );
});
