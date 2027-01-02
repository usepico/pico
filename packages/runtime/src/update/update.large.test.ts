import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { built, homeWith, launchLog, processesOf } from "../../test/lifecycle-process.ts";
import {
  agedHours,
  entries,
  exists,
  fileText,
  spawned,
  writeFile,
} from "../../test/runtime-process.ts";
import { updating, willBuild, withoutDependencies } from "../../test/update-process.ts";

const untilFile = (path: string) =>
  Effect.gen(function* () {
    while (!(yield* exists(path))) yield* Effect.sleep("20 millis");
  });

const isAlive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

const lines = (text: string) => text.split("\n").filter((line) => line !== "");

describe("usepico update --checkout", () => {
  it.live(
    "installs the checkout's dependencies, builds it, stages the build and restarts pico onto it with pico/server off, names the version that ran and the new one, removes its build, and a second update of the same build or of the current one during a trial restarts nothing",
    () =>
      Effect.gen(function* () {
        const { home, run, status, checkout, update } = yield* updating(built);
        yield* writeFile(
          `${home}/user/pico.toml`,
          '[plugins."@usepico/server"]\nenabled = false\n',
        );
        yield* willBuild(checkout, { version: "v1" });
        expect((yield* run(["start"])).code).toBe(0);
        const before = status().launcher;

        const updated = yield* update;
        expect(updated.stderr).toBe("");
        expect(updated.code, updated.stderr).toBe(0);
        const after = status();
        expect(after.running).toBe("v1");
        expect(after.launcher?.daemon?.ready).toBe(true);
        const out = lines(updated.stdout);
        expect(out[0]).toBe(`building pico from ${checkout}`);
        expect(out).toContain("staged v1");
        expect(out).toContain(`stopping pico for ${home}`);
        expect(out.at(-1)).toBe("pico updated to v1 (from dev)");
        expect(yield* launchLog(home)).toEqual([
          `version=dev pid=${before?.daemon?.pid} event=spawn`,
          `version=dev pid=${before?.daemon?.pid} event=ready`,
          `version=dev pid=${before?.daemon?.pid} event=exit code=0`,
          `version=v1 pid=${after.launcher?.daemon?.pid} event=spawn attempt=1`,
          `version=v1 pid=${after.launcher?.daemon?.pid} event=ready`,
        ]);
        expect(yield* entries(`${home}/cache/build`)).toEqual([]);

        yield* willBuild(checkout, { version: "v2" });
        const during = yield* update;
        expect(during.code, during.stderr).toBe(0);
        expect(lines(during.stdout).at(-1)).toBe("pico updated to v2 (from v1)");
        const trial = status();
        expect(trial).toMatchObject({ current: "dev", running: "v2" });

        const again = yield* update;
        expect(again.code, again.stderr).toBe(0);
        expect(lines(again.stdout).at(-1)).toBe("pico is already at v2");
        yield* willBuild(checkout, { version: "dev" });
        const current = yield* update;
        expect(current.code, current.stderr).toBe(0);
        expect(lines(current.stdout).at(-1)).toBe(
          "dev is already current, but pico runs v2 on trial",
        );
        expect(status()).toEqual(trial);
        expect((yield* launchLog(home)).length).toBe(8);
      }).pipe(Effect.scoped),
    120_000,
  );

  it.live(
    "with a pico.toml that the new version cannot start on, is refused before it stages anything: exit 78 with the file and the problem, pico keeps its daemon and version, and the update goes through once the file is fixed",
    () =>
      Effect.gen(function* () {
        const { home, run, status, checkout, update } = yield* updating(built);
        const file = `${home}/user/pico.toml`;
        yield* willBuild(checkout, { version: "v1" });
        expect((yield* run(["start"])).code).toBe(0);
        const before = status();
        yield* writeFile(file, '[plugins."@usepico/daemon"]\nenabled = "yes"\n');

        const refused = yield* update;
        expect(refused.code).toBe(78);
        expect(refused.stderr).toContain(
          `usepico: ${file}: [plugins."@usepico/daemon"]: enabled: invalid type: "yes", expected a boolean\n`,
        );
        expect(refused.stderr).toContain("usepico: pico was not updated and keeps running\n");
        expect(refused.stdout).not.toContain("staged v1");
        expect(status()).toEqual(before);
        expect(yield* entries(`${home}/versions`)).toEqual(["dev"]);
        expect(yield* entries(`${home}/cache/build`)).toEqual([]);

        yield* writeFile(file, "");
        const updated = yield* update;
        expect(updated.code, updated.stderr).toBe(0);
        expect(status().running).toBe("v1");
      }).pipe(Effect.scoped),
    120_000,
  );

  it.live(
    "with a bad enabled for a plugin only the current version has, is refused too, since the launcher rolls back to the current version when the trial fails",
    () =>
      Effect.gen(function* () {
        const { home, run, status, checkout, update } = yield* updating(built);
        yield* willBuild(checkout, { version: "v1" });
        expect((yield* run(["start"])).code).toBe(0);
        const before = status();
        const file = `${home}/user/pico.toml`;
        yield* writeFile(file, '[plugins."@usepico/shell"]\nenabled = "true"\n');
        const refused = yield* update;
        expect(refused.code).toBe(78);
        expect(refused.stderr).toContain(
          `usepico: ${file}: [plugins."@usepico/shell"]: enabled: invalid type: "true", expected a boolean\n`,
        );
        expect(status()).toEqual(before);
      }).pipe(Effect.scoped),
    120_000,
  );

  it.live(
    "restart during a trial checks the plugins of the staged version and of the current one, so a bad enabled of a plugin only one of them has is refused",
    () =>
      Effect.gen(function* () {
        const { home, run, status, checkout, update } = yield* updating(built);
        yield* willBuild(checkout, { version: "v1", plugins: ["fresh"] });
        expect((yield* run(["start"])).code).toBe(0);
        expect((yield* update).code).toBe(0);
        const trial = status();
        expect(trial).toMatchObject({ current: "dev", running: "v1" });
        const file = `${home}/user/pico.toml`;

        yield* writeFile(file, '[plugins."@acme/fresh"]\nenabled = "true"\n');
        const refused = yield* run(["restart"]);
        expect(refused.code).toBe(78);
        expect(refused.stderr).toContain(
          `usepico: ${file}: [plugins."@acme/fresh"]: enabled: invalid type: "true", expected a boolean\n`,
        );
        expect(status()).toEqual(trial);

        yield* writeFile(file, '[plugins."@usepico/shell"]\nenabled = "true"\n');
        const refusedForCurrent = yield* run(["restart"]);
        expect(refusedForCurrent.code).toBe(78);
        expect(refusedForCurrent.stderr).toContain(
          `usepico: ${file}: [plugins."@usepico/shell"]: enabled: invalid type: "true", expected a boolean\n`,
        );
        expect(status()).toEqual(trial);
      }).pipe(Effect.scoped),
    120_000,
  );

  it.live(
    "during a trial, restart and update check the plugins of the current version, not of the release that runs the command, so a bad enabled for a plugin only the current version has is refused",
    () =>
      Effect.gen(function* () {
        const { home, run, status, checkout, update } = yield* updating(built);
        yield* writeFile(
          `${home}/versions/dev/plugins/gone/package.json`,
          '{"name":"@acme/gone","exports":{".":"./index.ts"}}',
        );
        yield* willBuild(checkout, { version: "v1" });
        expect((yield* run(["start"])).code).toBe(0);
        expect((yield* update).code).toBe(0);
        const trial = status();
        expect(trial).toMatchObject({ current: "dev", running: "v1" });
        const file = `${home}/user/pico.toml`;
        yield* writeFile(file, '[plugins."@acme/gone"]\nenabled = "true"\n');
        const message = `usepico: ${file}: [plugins."@acme/gone"]: enabled: invalid type: "true", expected a boolean\n`;

        const restart = yield* run(["restart"]);
        expect(restart.code).toBe(78);
        expect(restart.stderr).toContain(message);
        expect(status()).toEqual(trial);

        yield* willBuild(checkout, { version: "v2" });
        const again = yield* update;
        expect(again.code).toBe(78);
        expect(again.stderr).toContain(message);
        expect(status()).toEqual(trial);
      }).pipe(Effect.scoped),
    120_000,
  );

  it.live(
    "when pico is not running, says it is already at the current version, else stages the build and starts nothing, says which staged version runs next when the build is the current one, and the next start runs the staged one; a relative --checkout is the working directory's",
    () =>
      Effect.gen(function* () {
        const { home, run, status, checkout } = yield* updating(built);
        yield* willBuild(checkout, { version: "dev" });
        const update = run(["update", "--checkout", "checkout"]);
        const current = yield* update;
        expect(current.code, current.stderr).toBe(0);
        expect(lines(current.stdout).at(-1)).toBe("pico is already at dev");
        expect(status()).toMatchObject({ current: "dev", staged: null });
        yield* willBuild(checkout, { version: "v1" });
        const updated = yield* update;
        expect(updated.code, updated.stderr).toBe(0);
        expect(lines(updated.stdout)[0]).toBe(`building pico from ${checkout}`);
        expect(lines(updated.stdout).slice(-2)).toEqual([
          "staged v1",
          `pico is not running for ${home}; the next \`usepico start\` runs v1 (now dev)`,
        ]);
        expect(processesOf(home)).toEqual([]);
        expect(status()).toMatchObject({ launcher: null, running: null });
        yield* willBuild(checkout, { version: "dev" });
        const staged = yield* update;
        expect(staged.code, staged.stderr).toBe(0);
        expect(lines(staged.stdout).at(-1)).toBe(
          "dev is already current, but v1 is staged, so pico runs v1 when it next starts",
        );
        expect(status()).toMatchObject({
          current: "dev",
          staged: { version: "v1" },
        });
        expect(yield* exists(`${home}/state/launch.log`)).toBe(false);
        expect((yield* run(["start"])).code).toBe(0);
        expect(status().running).toBe("v1");
      }).pipe(Effect.scoped),
    120_000,
  );

  it.live(
    "two different uncommitted edits of one commit build under two names, and pico runs each in turn",
    () =>
      Effect.gen(function* () {
        const { run, status, checkout, update } = yield* updating(built);
        yield* willBuild(checkout, { named: true });
        expect((yield* run(["start"])).code).toBe(0);
        const sha = Bun.spawnSync(["git", "rev-parse", "HEAD"], { cwd: checkout })
          .stdout.toString()
          .slice(0, 12);
        const dirty = new RegExp(`^${sha}-dirty-[0-9a-f]{12}$`, "u");
        const runs: Array<string | null> = [];
        for (const edit of ["one", "two"]) {
          yield* writeFile(`${checkout}/edit.txt`, edit);
          const updated = yield* update;
          expect(updated.stderr).toBe("");
          expect(updated.code, updated.stderr).toBe(0);
          runs.push(status().running);
        }
        expect(runs[0]).toMatch(dirty);
        expect(runs[1]).toMatch(dirty);
        expect(runs[1]).not.toBe(runs[0]);
      }).pipe(Effect.scoped),
    120_000,
  );

  it.live(
    "fails on a missing directory, on one without the build script, on a git checkout of another package and on one that is not a git checkout, and leaves the home as it was",
    () =>
      Effect.gen(function* () {
        const { root, home, run } = yield* homeWith(built);
        const plain = `${root}/plain`;
        yield* writeFile(`${plain}/notes.txt`, "");
        const copied = `${root}/copied`;
        yield* writeFile(`${copied}/scripts/release.ts`, "");
        yield* writeFile(`${copied}/package.json`, '{"name":"pico"}');
        const probe = `${root}/probe`;
        yield* writeFile(`${probe}/scripts/release.ts`, "");
        Bun.spawnSync(["git", "init", "--quiet"], { cwd: probe });
        const files = yield* entries(home, { recursive: true });
        const update = (checkout: string) => run(["update", "--checkout", checkout]);
        expect(yield* update(`${root}/missing`)).toEqual({
          code: 1,
          stdout: "",
          stderr: `usepico: ${root}/missing is not a directory; --checkout takes the root of a usepico/pico checkout\n`,
        });
        expect(yield* update(plain)).toEqual({
          code: 1,
          stdout: "",
          stderr: `usepico: ${plain} does not contain scripts/release.ts; --checkout takes the root of a usepico/pico checkout\n`,
        });
        expect(yield* update(probe)).toEqual({
          code: 1,
          stdout: "",
          stderr: `usepico: ${probe} is not a usepico/pico checkout: its package.json does not name the package "pico"\n`,
        });
        yield* writeFile(`${probe}/package.json`, '{"name":"probe"}');
        expect((yield* update(probe)).stderr).toContain("does not name the package");
        const notGit = yield* update(copied);
        expect(notGit.code, notGit.stderr).toBe(1);
        expect(notGit.stderr).toMatch(
          new RegExp(
            `^usepico: ${RegExp.escape(copied)} is not a git checkout: fatal: not a git repository`,
            "u",
          ),
        );
        expect(yield* entries(home, { recursive: true })).toEqual(files);
      }),
    120_000,
  );

  it.live(
    "a build or a dependency install that fails shows its error, stages nothing, removes its build and leaves pico running as it was, with the checkout's lockfile kept, though it is out of date",
    () =>
      Effect.gen(function* () {
        const { home, run, status, checkout, update } = yield* updating(built);
        expect((yield* run(["start"])).code).toBe(0);
        const before = status();
        const lockfile = yield* fileText(`${checkout}/bun.lock`);
        const failures = [
          [
            willBuild(checkout, { fail: "error: Unexpected ;" }),
            "error: Unexpected ;\nusepico: could not build pico (bun exited with code 1)\n",
          ],
          [
            Effect.andThen(willBuild(checkout, { version: "v1" }), withoutDependencies(checkout)),
            "usepico: could not install the checkout's dependencies (bun exited with code 1)\n",
          ],
        ] as const;
        for (const [failing, error] of failures) {
          yield* failing;
          const updated = yield* update;
          expect(updated.code, updated.stderr).toBe(1);
          expect(updated.stderr).toContain(error);
          expect(status()).toEqual(before);
          expect(yield* entries(`${home}/cache/build`)).toEqual([]);
        }
        expect(yield* fileText(`${checkout}/bun.lock`)).toBe(lockfile);
      }).pipe(Effect.scoped),
    120_000,
  );

  it.live(
    "a build that fails its version check or that pico-launcher refuses to stage fails with what they print, and stages nothing or restarts nothing",
    () =>
      Effect.gen(function* () {
        const { home, run, status, checkout, update } = yield* updating(built);
        expect((yield* run(["start"])).code).toBe(0);
        const before = status();
        yield* willBuild(checkout, { version: "v1", check: "fails" });
        const unversioned = yield* update;
        expect(unversioned.code, unversioned.stderr).toBe(65);
        expect(unversioned.stderr).toMatch(
          new RegExp(
            `^no version in this build\npico-launcher: ${RegExp.escape(home)}/cache/build/\\d+/release: the version check exited with code 1\n$`,
            "u",
          ),
        );
        expect(status()).toEqual(before);
        yield* willBuild(checkout, { version: "V1" });
        const refused = yield* update;
        expect(refused.code, refused.stderr).toBe(65);
        expect(refused.stderr).toMatch(/^pico-launcher: .*V1.*\n$/u);
        expect(lines(refused.stdout)).not.toContain(`stopping pico for ${home}`);
        expect(status()).toEqual(before);
      }).pipe(Effect.scoped),
    120_000,
  );

  it.live(
    "a build whose daemon never gets ready rolls back, and update exits 1 naming the version that runs instead and the log",
    () =>
      Effect.gen(function* () {
        const { home, run, status, checkout, update } = yield* updating(built);
        yield* willBuild(checkout, { version: "v1", daemon: "crashes" });
        expect((yield* run(["start"])).code).toBe(0);
        const updated = yield* update;
        expect(updated.code, updated.stderr).toBe(1);
        expect(updated.stderr).toContain(
          "usepico: v1 did not start and was rolled back to dev. Its starts, oldest first:",
        );
        expect(updated.stderr).toContain("- Restricted start 3 ");
        expect(updated.stderr).toContain(`The record is ${home}/state/rolled-back.json.`);
        expect(updated.stderr).toContain(
          `The output of pico-launcher is in ${home}/logs/launcher.log.`,
        );
        expect(
          updated.stderr.endsWith("usepico: v1 did not start, so pico-launcher runs dev instead\n"),
        ).toBe(true);
        expect(updated.stderr.split("rolled back to dev").length - 1).toBe(1);
        expect(status()).toMatchObject({ running: "dev", staged: null });
        const record = `${home}/state/rolled-back.json`;
        expect((yield* Effect.promise(() => Bun.file(record).stat())).mode & 0o777).toBe(0o600);
        const again = yield* run(["restart"]);
        expect(again.code, again.stderr).toBe(0);
        expect(again.stderr).not.toContain("rolled back");
        expect((yield* Effect.promise(() => Bun.file(record).stat())).mode & 0o777).toBe(0o600);
      }).pipe(Effect.scoped),
    120_000,
  );

  it.live(
    "an update killed during its build leaves a build directory that the next update removes while the killed build still runs, so nothing is left once that build ends; it keeps a running build's directory unless it is older than six hours, and anything else",
    () =>
      Effect.gen(function* () {
        const { root, home, binaries, checkout, update } = yield* updating(built);
        yield* willBuild(checkout, { version: "v1", hang: `${root}/building` });
        const killed = yield* spawned({
          runtime: [binaries.pico],
          args: ["--home", home, "update", "--checkout", checkout],
          root,
        });
        yield* untilFile(`${root}/building`);
        const [builder = 0, parent = 0] = (yield* Effect.promise(() =>
          Bun.file(`${root}/building`).text(),
        ))
          .split(" ")
          .map(Number);
        expect(parent).toBe(killed.pid);
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            if (isAlive(builder)) process.kill(builder, "SIGKILL");
          }),
        );
        yield* killed.signal("SIGKILL");
        const leftover = yield* entries(`${home}/cache/build`);
        expect(leftover).toHaveLength(1);
        expect(yield* entries(`${home}/cache/build/${leftover[0]}`)).toEqual(["release"]);

        const other = Bun.spawn(["sleep", "60"], { stdin: "ignore" });
        yield* Effect.addFinalizer(() => Effect.sync(() => other.kill("SIGKILL")));
        yield* writeFile(`${home}/cache/build/${other.pid}/pico-runtime`, "");
        yield* writeFile(`${home}/cache/build/notes/kept`, "");
        yield* writeFile(`${home}/cache/build/1/pico-runtime`, "");
        const reused = `${home}/cache/build/${process.pid}`;
        yield* writeFile(`${reused}/pico-runtime`, "");
        for (const dir of [reused, `${home}/cache/build/notes`]) yield* agedHours(dir, 7);
        yield* willBuild(checkout, { version: "v1" });
        const next = yield* update;
        expect(next.code, next.stderr).toBe(0);
        const kept = ["1", String(other.pid), "notes"].toSorted();
        expect(yield* entries(`${home}/cache/build`)).toEqual(kept);
        expect(isAlive(builder)).toBe(true);
        yield* writeFile(`${root}/building.done`, "");
        while (isAlive(builder)) yield* Effect.sleep("20 millis");
        expect(yield* entries(`${home}/cache/build`)).toEqual(kept);
      }).pipe(Effect.scoped),
    120_000,
  );

  it.live(
    "says which tool it needs when git or bun is not on PATH",
    () =>
      Effect.gen(function* () {
        const { root, run, status, checkout } = yield* updating(built);
        yield* willBuild(checkout, { version: "v1" });
        const gitOnly = `${root}/git-only`;
        yield* writeFile(`${gitOnly}/.keep`, "");
        const git = Bun.which("git");
        expect(git).not.toBeNull();
        Bun.spawnSync(["ln", "-s", git ?? "", `${gitOnly}/git`]);
        const update = (path: string) => run(["update", "--checkout", checkout], { PATH: path });
        const noGit = yield* update(`${root}/nothing`);
        expect(noGit.code, noGit.stderr).toBe(1);
        expect(noGit.stderr).toMatch(
          /^usepico: could not run git: .+\nusepico: update needs git on PATH to read the checkout's commit\n$/u,
        );
        const noBun = yield* update(gitOnly);
        expect(noBun.code, noBun.stderr).toBe(1);
        expect(noBun.stderr).toMatch(
          /^usepico: could not run bun, which update needs on PATH: .+\n$/u,
        );
        expect(status().staged).toBeNull();
      }),
    120_000,
  );
});
