import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import {
  builtInto,
  installed,
  launcherStatus,
  launchLog,
  leftRunning,
  pico,
  processesOf,
} from "../../test/lifecycle-process.ts";
import {
  agedHours,
  entries,
  exists,
  fileText,
  finished,
  spawned,
  tempDir,
  writeFile,
} from "../../test/runtime-process.ts";
import { fakeCheckout, willBuild, withoutDependencies } from "../../test/update-process.ts";

const untilFile = (path: string) =>
  Effect.gen(function* () {
    while (!(yield* exists(path))) yield* Effect.sleep("20 millis");
  });

const built = builtInto("update-test");

const isAlive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

const lines = (text: string) => text.split("\n").filter((line) => line !== "");

describe("pico update --checkout", () => {
  it.live(
    "installs the checkout's dependencies, builds it, stages the build and restarts pico onto it with pico/server off, names the version that ran and the new one, removes its build, and a second update of the same build or of the current one during a trial restarts nothing",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const binaries = yield* built;
        const home = yield* installed(root, binaries);
        yield* Effect.addFinalizer(() => leftRunning(binaries, home));
        yield* writeFile(
          `${home}/user/pico.toml`,
          '[plugins."@pico/plugin-server"]\nenabled = false\n',
        );
        const checkout = yield* fakeCheckout(root);
        yield* willBuild(checkout, { version: "v1" });
        expect((yield* pico(binaries, root, ["--home", home, "start"])).code).toBe(0);
        const before = launcherStatus(binaries, home).launcher;

        const updated = yield* pico(binaries, root, [
          "--home",
          home,
          "update",
          "--checkout",
          checkout,
        ]);
        expect(updated.stderr).toBe("");
        expect(updated.code).toBe(0);
        const after = launcherStatus(binaries, home);
        expect(after.running).toBe("v1");
        expect(after.launcher?.daemon?.ready).toBe(true);
        const out = lines(updated.stdout);
        expect(out[0]).toBe(`building pico-runtime from ${checkout}`);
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

        const update = pico(binaries, root, ["--home", home, "update", "--checkout", checkout]);
        yield* willBuild(checkout, { version: "v2" });
        const during = yield* update;
        expect(during.code).toBe(0);
        expect(lines(during.stdout).at(-1)).toBe("pico updated to v2 (from v1)");
        const trial = launcherStatus(binaries, home);
        expect(trial).toMatchObject({ current: "dev", running: "v2" });

        const again = yield* update;
        expect(again.code).toBe(0);
        expect(lines(again.stdout).at(-1)).toBe("pico is already at v2");
        yield* willBuild(checkout, { version: "dev" });
        const current = yield* update;
        expect(current.code).toBe(0);
        expect(lines(current.stdout).at(-1)).toBe(
          "dev is already current, but pico runs v2 on trial",
        );
        expect(launcherStatus(binaries, home)).toEqual(trial);
        expect((yield* launchLog(home)).length).toBe(8);
      }).pipe(Effect.scoped),
    120_000,
  );

  it.live(
    "installs the checkout's plugins after its build passes its check: a change to them alone restarts pico on the version it runs, and an update that changes neither restarts nothing",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const binaries = yield* built;
        const home = yield* installed(root, binaries);
        yield* Effect.addFinalizer(() => leftRunning(binaries, home));
        const checkout = yield* fakeCheckout(root);
        yield* willBuild(checkout, { version: "dev", plugins: { "@acme/plugin-x": "v1" } });
        expect((yield* pico(binaries, root, ["--home", home, "start"])).code).toBe(0);
        const before = launcherStatus(binaries, home).launcher;
        const update = pico(binaries, root, ["--home", home, "update", "--checkout", checkout]);

        const changed = yield* update;
        expect(changed.stderr).toBe("");
        expect(changed.code).toBe(0);
        expect(lines(changed.stdout).at(-1)).toBe("pico restarted on dev with the new plugins");
        expect(yield* fileText(`${home}/state/plugins.json`)).toBe('{"@acme/plugin-x":"v1"}');
        const after = launcherStatus(binaries, home);
        expect(after.running).toBe("dev");
        expect(after.launcher?.daemon?.pid).not.toBe(before?.daemon?.pid);
        expect(yield* launchLog(home)).toEqual([
          `version=dev pid=${before?.daemon?.pid} event=spawn`,
          `version=dev pid=${before?.daemon?.pid} event=ready`,
          `version=dev pid=${before?.daemon?.pid} event=exit code=0`,
          `version=dev pid=${after.launcher?.daemon?.pid} event=spawn`,
          `version=dev pid=${after.launcher?.daemon?.pid} event=ready`,
        ]);

        const same = yield* update;
        expect(same.code).toBe(0);
        expect(lines(same.stdout).at(-1)).toBe("pico is already at dev");
        expect(launcherStatus(binaries, home).launcher).toEqual(after.launcher);
        expect((yield* launchLog(home)).length).toBe(5);

        yield* pico(binaries, root, ["--home", home, "stop"]);
        yield* willBuild(checkout, { version: "dev", plugins: { "@acme/plugin-x": "v2" } });
        const stopped = yield* update;
        expect(stopped.code).toBe(0);
        expect(lines(stopped.stdout).at(-1)).toBe(
          `pico is already at dev; pico is not running for ${home}, and the next \`pico start\` loads the new plugins`,
        );
        expect(processesOf(home)).toEqual([]);
      }).pipe(Effect.scoped),
    120_000,
  );

  it.live(
    "restarts pico when it runs other plugins than state/plugins.json names, as after an update stopped before its restart, though nothing changed, and then restarts nothing",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const binaries = yield* built;
        const home = yield* installed(root, binaries);
        yield* Effect.addFinalizer(() => leftRunning(binaries, home));
        const checkout = yield* fakeCheckout(root);
        yield* willBuild(checkout, { version: "dev", plugins: { "@acme/plugin-x": "v1" } });
        expect((yield* pico(binaries, root, ["--home", home, "start"])).code).toBe(0);
        const before = launcherStatus(binaries, home).launcher;
        yield* writeFile(`${home}/state/plugins.json`, '{"@acme/plugin-x":"v1"}');
        const update = pico(binaries, root, ["--home", home, "update", "--checkout", checkout]);

        const stale = yield* update;
        expect(stale.code).toBe(0);
        expect(lines(stale.stdout).at(-1)).toBe("pico restarted on dev with the new plugins");
        const after = launcherStatus(binaries, home).launcher;
        expect(after?.daemon?.pid).not.toBe(before?.daemon?.pid);

        const again = yield* update;
        expect(again.code).toBe(0);
        expect(lines(again.stdout).at(-1)).toBe("pico is already at dev");
        expect(launcherStatus(binaries, home).launcher).toEqual(after);
      }).pipe(Effect.scoped),
    120_000,
  );

  it.live(
    "a plugin install that fails shows its error, stages nothing, removes its build and leaves pico running as it was",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const binaries = yield* built;
        const home = yield* installed(root, binaries);
        yield* Effect.addFinalizer(() => leftRunning(binaries, home));
        const checkout = yield* fakeCheckout(root);
        yield* willBuild(checkout, { version: "v1", pluginsFail: "no plugins/ here" });
        expect((yield* pico(binaries, root, ["--home", home, "start"])).code).toBe(0);
        const before = launcherStatus(binaries, home);
        const updated = yield* pico(binaries, root, [
          "--home",
          home,
          "update",
          "--checkout",
          checkout,
        ]);
        expect(updated.code).toBe(1);
        expect(updated.stderr).toContain(
          "no plugins/ here\npico: could not install the checkout's plugins (bun exited with code 1)\n",
        );
        expect(launcherStatus(binaries, home)).toEqual(before);
        expect(yield* entries(`${home}/cache/build`)).toEqual([]);
      }).pipe(Effect.scoped),
    120_000,
  );

  it.live(
    "when pico is not running, says it is already at the current version, else stages the build and starts nothing, says which staged version runs next when the build is the current one, and the next start runs the staged one; a relative --checkout is the working directory's",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const binaries = yield* built;
        const home = yield* installed(root, binaries);
        yield* Effect.addFinalizer(() => leftRunning(binaries, home));
        const checkout = yield* fakeCheckout(root);
        yield* willBuild(checkout, { version: "dev" });
        const update = pico(binaries, root, ["--home", home, "update", "--checkout", "checkout"]);
        const current = yield* update;
        expect(current.code).toBe(0);
        expect(lines(current.stdout).at(-1)).toBe("pico is already at dev");
        expect(launcherStatus(binaries, home)).toMatchObject({ current: "dev", staged: null });
        yield* willBuild(checkout, { version: "v1" });
        const updated = yield* update;
        expect(updated.code).toBe(0);
        expect(lines(updated.stdout)[0]).toBe(`building pico-runtime from ${checkout}`);
        expect(lines(updated.stdout).slice(-2)).toEqual([
          "staged v1",
          `pico is not running for ${home}; the next \`pico start\` runs v1 (now dev)`,
        ]);
        expect(processesOf(home)).toEqual([]);
        expect(launcherStatus(binaries, home)).toMatchObject({ launcher: null, running: null });
        yield* willBuild(checkout, { version: "dev" });
        const staged = yield* update;
        expect(staged.code).toBe(0);
        expect(lines(staged.stdout).at(-1)).toBe(
          "dev is already current, but v1 is staged, so pico runs v1 when it next starts",
        );
        expect(launcherStatus(binaries, home)).toMatchObject({
          current: "dev",
          staged: { version: "v1" },
        });
        expect(yield* exists(`${home}/state/launch.log`)).toBe(false);
        expect((yield* pico(binaries, root, ["--home", home, "start"])).code).toBe(0);
        expect(launcherStatus(binaries, home).running).toBe("v1");
      }).pipe(Effect.scoped),
    120_000,
  );

  it.live(
    "two different uncommitted edits of one commit build under two names, and pico runs each in turn",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const binaries = yield* built;
        const home = yield* installed(root, binaries);
        yield* Effect.addFinalizer(() => leftRunning(binaries, home));
        const checkout = yield* fakeCheckout(root);
        yield* willBuild(checkout, { named: true });
        expect((yield* pico(binaries, root, ["--home", home, "start"])).code).toBe(0);
        const update = pico(binaries, root, ["--home", home, "update", "--checkout", checkout]);
        const sha = Bun.spawnSync(["git", "rev-parse", "HEAD"], { cwd: checkout })
          .stdout.toString()
          .slice(0, 12);
        const dirty = new RegExp(`^${sha}-dirty-[0-9a-f]{12}$`, "u");
        const runs: Array<string | null> = [];
        for (const edit of ["one", "two"]) {
          yield* writeFile(`${checkout}/edit.txt`, edit);
          const updated = yield* update;
          expect(updated.stderr).toBe("");
          expect(updated.code).toBe(0);
          runs.push(launcherStatus(binaries, home).running);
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
        const root = yield* tempDir;
        const binaries = yield* built;
        const home = yield* installed(root, binaries);
        const plain = `${root}/plain`;
        yield* writeFile(`${plain}/notes.txt`, "");
        const copied = `${root}/copied`;
        yield* writeFile(`${copied}/scripts/build-runtime.ts`, "");
        yield* writeFile(`${copied}/package.json`, '{"name":"pico"}');
        const probe = `${root}/probe`;
        yield* writeFile(`${probe}/scripts/build-runtime.ts`, "");
        Bun.spawnSync(["git", "init", "--quiet"], { cwd: probe });
        const files = yield* entries(home, { recursive: true });
        const update = (checkout: string) =>
          pico(binaries, root, ["--home", home, "update", "--checkout", checkout]);
        expect(yield* update(`${root}/missing`)).toEqual({
          code: 1,
          stdout: "",
          stderr: `pico: ${root}/missing is not a directory; --checkout takes the root of a usepico/pico checkout\n`,
        });
        expect(yield* update(plain)).toEqual({
          code: 1,
          stdout: "",
          stderr: `pico: ${plain} does not contain scripts/build-runtime.ts; --checkout takes the root of a usepico/pico checkout\n`,
        });
        expect(yield* update(probe)).toEqual({
          code: 1,
          stdout: "",
          stderr: `pico: ${probe} is not a usepico/pico checkout: its package.json does not name the package "pico"\n`,
        });
        yield* writeFile(`${probe}/package.json`, '{"name":"probe"}');
        expect((yield* update(probe)).stderr).toContain("does not name the package");
        const notGit = yield* update(copied);
        expect(notGit.code).toBe(1);
        expect(notGit.stderr).toMatch(
          new RegExp(
            `^pico: ${RegExp.escape(copied)} is not a git checkout: fatal: not a git repository`,
            "u",
          ),
        );
        expect(yield* entries(home, { recursive: true })).toEqual(files);
      }),
    120_000,
  );

  it.live(
    "a build that fails shows its error, stages nothing, removes its build and leaves pico running as it was, with its plugins as they were",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const binaries = yield* built;
        const home = yield* installed(root, binaries);
        yield* Effect.addFinalizer(() => leftRunning(binaries, home));
        const checkout = yield* fakeCheckout(root);
        yield* willBuild(checkout, {
          fail: "error: Unexpected ;",
          plugins: { "@acme/plugin-x": "v1" },
        });
        expect((yield* pico(binaries, root, ["--home", home, "start"])).code).toBe(0);
        const before = launcherStatus(binaries, home);
        const pluginsJson = '{"@acme/plugin-x": "v0"}\n';
        yield* writeFile(`${home}/state/plugins.json`, pluginsJson);
        yield* writeFile(`${home}/plugins/@acme/plugin-x/v0/package.json`, "{}\n");
        const plugins = yield* entries(`${home}/plugins`, { recursive: true });
        const updated = yield* pico(binaries, root, [
          "--home",
          home,
          "update",
          "--checkout",
          checkout,
        ]);
        expect(updated.code).toBe(1);
        expect(updated.stderr).toContain(
          "error: Unexpected ;\npico: could not build pico-runtime (bun exited with code 1)\n",
        );
        expect(launcherStatus(binaries, home)).toEqual(before);
        expect(yield* fileText(`${home}/state/plugins.json`)).toBe(pluginsJson);
        expect(yield* entries(`${home}/plugins`, { recursive: true })).toEqual(plugins);
        expect(yield* entries(`${home}/cache/build`)).toEqual([]);
      }).pipe(Effect.scoped),
    120_000,
  );

  it.live(
    "a build that fails its version check or that pico-launcher refuses to stage fails with what they print, and stages nothing or restarts nothing",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const binaries = yield* built;
        const home = yield* installed(root, binaries);
        yield* Effect.addFinalizer(() => leftRunning(binaries, home));
        const checkout = yield* fakeCheckout(root);
        expect((yield* pico(binaries, root, ["--home", home, "start"])).code).toBe(0);
        const before = launcherStatus(binaries, home);
        const update = pico(binaries, root, ["--home", home, "update", "--checkout", checkout]);
        yield* willBuild(checkout, { plugins: { "@acme/plugin-x": "v1" } });
        const unversioned = yield* update;
        expect(unversioned.code).toBe(1);
        expect(unversioned.stderr).toMatch(
          new RegExp(
            `^pico: the build failed its check: ${RegExp.escape(home)}/cache/build/\\d+/pico-runtime --home ${RegExp.escape(home)} version exited with code 1\npico: no version in this build\n$`,
            "u",
          ),
        );
        expect(yield* exists(`${home}/state/plugins.json`)).toBe(false);
        yield* willBuild(checkout, { version: "V1" });
        const refused = yield* update;
        expect(refused.code).toBe(65);
        expect(refused.stderr).toMatch(/^pico-launcher: .*V1.*\n$/u);
        expect(lines(refused.stdout)).not.toContain(`stopping pico for ${home}`);
        expect(launcherStatus(binaries, home)).toEqual(before);
      }).pipe(Effect.scoped),
    120_000,
  );

  it.live(
    "a build that prints no version within 30 seconds is killed, and update fails saying so, stages nothing and removes its build",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const binaries = yield* built;
        const home = yield* installed(root, binaries);
        const checkout = yield* fakeCheckout(root);
        const pidFile = `${root}/silent.pid`;
        yield* willBuild(checkout, { silent: pidFile });
        const before = launcherStatus(binaries, home);
        const silent = yield* finished(
          {
            runtime: [binaries.pico],
            args: ["--home", home, "update", "--checkout", checkout],
            root,
            env: {},
          },
          "60 seconds",
        );
        expect(silent.code).toBe(1);
        expect(silent.stderr).toMatch(
          new RegExp(
            `^pico: the build failed its check: ${RegExp.escape(home)}/cache/build/\\d+/pico-runtime --home ${RegExp.escape(home)} version printed no version within 30s; killed it\n$`,
            "u",
          ),
        );
        const pid = Number((yield* Effect.promise(() => Bun.file(pidFile).text())).trim());
        expect(isAlive(pid)).toBe(false);
        expect(launcherStatus(binaries, home)).toEqual(before);
        expect(yield* entries(`${home}/cache/build`)).toEqual([]);
      }),
    120_000,
  );

  it.live(
    "a build whose daemon never gets ready rolls back, and update exits 1 naming the version that runs instead and the log",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const binaries = yield* built;
        const home = yield* installed(root, binaries);
        yield* Effect.addFinalizer(() => leftRunning(binaries, home));
        const checkout = yield* fakeCheckout(root);
        yield* willBuild(checkout, { version: "v1", daemon: "crashes" });
        expect((yield* pico(binaries, root, ["--home", home, "start"])).code).toBe(0);
        const updated = yield* pico(binaries, root, [
          "--home",
          home,
          "update",
          "--checkout",
          checkout,
        ]);
        expect(updated.code).toBe(1);
        expect(updated.stderr).toBe(
          `pico: v1 did not start, so pico-launcher runs dev instead; see ${home}/logs/launcher.log\n`,
        );
        expect(launcherStatus(binaries, home)).toMatchObject({ running: "dev", staged: null });
      }).pipe(Effect.scoped),
    120_000,
  );

  it.live(
    "an update killed during its build leaves a build directory that the next update removes while the killed build still runs, so nothing is left once that build ends; it keeps a running build's directory unless it is older than six hours, and anything else",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const binaries = yield* built;
        const home = yield* installed(root, binaries);
        const checkout = yield* fakeCheckout(root);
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
        expect(yield* entries(`${home}/cache/build/${leftover[0]}`)).toContain("pico-runtime");

        const other = Bun.spawn(["sleep", "60"], { stdin: "ignore" });
        yield* Effect.addFinalizer(() => Effect.sync(() => other.kill("SIGKILL")));
        yield* writeFile(`${home}/cache/build/${other.pid}/pico-runtime`, "");
        yield* writeFile(`${home}/cache/build/notes/kept`, "");
        yield* writeFile(`${home}/cache/build/1/pico-runtime`, "");
        const reused = `${home}/cache/build/${process.pid}`;
        yield* writeFile(`${reused}/pico-runtime`, "");
        for (const dir of [reused, `${home}/cache/build/notes`]) yield* agedHours(dir, 7);
        yield* willBuild(checkout, { version: "v1" });
        const next = yield* pico(binaries, root, [
          "--home",
          home,
          "update",
          "--checkout",
          checkout,
        ]);
        expect(next.code).toBe(0);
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
    "keeps the checkout's lockfile: a checkout whose lockfile is out of date fails to install and stages nothing",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const binaries = yield* built;
        const home = yield* installed(root, binaries);
        const checkout = yield* fakeCheckout(root);
        yield* willBuild(checkout, { version: "v1" });
        const lockfile = yield* Effect.promise(() => Bun.file(`${checkout}/bun.lock`).text());
        yield* withoutDependencies(checkout);
        const updated = yield* pico(binaries, root, [
          "--home",
          home,
          "update",
          "--checkout",
          checkout,
        ]);
        expect(updated.code).toBe(1);
        expect(updated.stderr).toContain(
          "pico: could not install the checkout's dependencies (bun exited with code 1)",
        );
        expect(yield* Effect.promise(() => Bun.file(`${checkout}/bun.lock`).text())).toBe(lockfile);
        expect(launcherStatus(binaries, home).staged).toBeNull();
      }),
    120_000,
  );

  it.live(
    "says which tool it needs when git or bun is not on PATH",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const binaries = yield* built;
        const home = yield* installed(root, binaries);
        const checkout = yield* fakeCheckout(root);
        yield* willBuild(checkout, { version: "v1" });
        const gitOnly = `${root}/git-only`;
        yield* writeFile(`${gitOnly}/.keep`, "");
        const git = Bun.which("git");
        expect(git).not.toBeNull();
        Bun.spawnSync(["ln", "-s", git ?? "", `${gitOnly}/git`]);
        const update = (path: string) =>
          pico(binaries, root, ["--home", home, "update", "--checkout", checkout], { PATH: path });
        const noGit = yield* update(`${root}/nothing`);
        expect(noGit.code).toBe(1);
        expect(noGit.stderr).toMatch(
          /^pico: could not run git: .+\npico: update needs git on PATH to read the checkout's commit\n$/u,
        );
        const noBun = yield* update(gitOnly);
        expect(noBun.code).toBe(1);
        expect(noBun.stderr).toMatch(
          /^pico: could not run bun, which update needs on PATH: .+\n$/u,
        );
        expect(launcherStatus(binaries, home).staged).toBeNull();
      }),
    120_000,
  );

  it.live(
    "exits 64 naming --checkout when it is missing or empty, and makes no home",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const run = yield* finished({ args: ["--home", `${root}/home`, "update"], root });
        expect(run.code).toBe(64);
        expect(run.stderr).toContain("Missing required flag: --checkout");
        const empty = yield* finished({
          args: ["--home", `${root}/home`, "update", "--checkout", ""],
          root,
        });
        expect(empty.code).toBe(64);
        expect(empty.stderr).toContain("--checkout");
        expect(yield* exists(`${root}/home`)).toBe(false);
      }),
    60_000,
  );

  it.live(
    "exits 64 naming PICO_LAUNCHER when it runs without it, and makes no home",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/home`;
        expect(
          yield* finished({ args: ["--home", home, "update", "--checkout", root], root }),
        ).toEqual({
          code: 64,
          stdout: "",
          stderr:
            "pico: update needs the path to pico-launcher in PICO_LAUNCHER; run it as `pico update`, which sets PICO_LAUNCHER to the pico-launcher beside it\n",
        });
        expect(yield* exists(home)).toBe(false);
      }),
    60_000,
  );
});
