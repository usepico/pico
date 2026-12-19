import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import {
  built,
  installed,
  launcherStatus,
  launchLog,
  leftRunning,
  pathWithServiceManagers,
  pico,
  processesOf,
  withoutPids,
} from "../../test/lifecycle-process.ts";
import { withFirstParty } from "../../test/first-party.ts";
import { exists, finished, spawned, tempDir, writeFile } from "../../test/runtime-process.ts";

const running = [
  "starting pico for <home>",
  "waiting for the daemon to be ready",
  "pico is running: launcher pid <pid>, daemon pid <pid>, version dev",
  "",
].join("\n");

// One home through start, a second start, restart and stop, with what each step must show.
const lifecycle = (pluginServer: "on" | "off") =>
  Effect.gen(function* () {
    const root = yield* tempDir;
    const binaries = yield* built;
    const home = yield* installed(root, binaries);
    yield* withFirstParty(home);
    yield* Effect.addFinalizer(() => leftRunning(binaries, home));
    if (pluginServer === "off")
      yield* writeFile(`${home}/user/pico.toml`, '[plugins."@usepico/server"]\nenabled = false\n');
    const env = { PATH: yield* pathWithServiceManagers(root) };
    const run = (...args: ReadonlyArray<string>) =>
      Effect.map(pico(binaries, root, ["--home", home, ...args], env), (result) => ({
        code: result.code,
        stdout: withoutPids(result.stdout, home),
        stderr: withoutPids(result.stderr, home),
      }));
    const transcript: unknown[] = [];

    const started = yield* run("start");
    expect(started).toEqual({ code: 0, stdout: running, stderr: "" });
    const first = launcherStatus(binaries, home);
    expect(first.launcher?.daemon?.ready).toBe(true);
    expect(first.running).toBe("dev");
    const status = yield* run("status");
    expect(status.code).toBe(0);
    expect(status.stdout).toContain("daemon: pid <pid>, ready\nrunning: dev\n");

    const again = yield* run("start");
    expect(again).toEqual({
      code: 0,
      stdout:
        "pico is already running for <home> (launcher pid <pid>)\npico is running: launcher pid <pid>, daemon pid <pid>, version dev\n",
      stderr: "",
    });
    expect(launcherStatus(binaries, home).launcher).toEqual(first.launcher);

    const restarted = yield* run("restart");
    expect(restarted).toEqual({
      code: 0,
      stdout: `stopping pico for <home>\npico stopped\n${running}`,
      stderr: "",
    });
    const second = launcherStatus(binaries, home).launcher;
    expect(second?.daemon?.ready).toBe(true);
    expect(second?.daemon?.pid).not.toBe(first.launcher?.daemon?.pid);
    const oldDaemon = first.launcher?.daemon?.pid;
    const newDaemon = second?.daemon?.pid;
    expect(yield* launchLog(home)).toEqual([
      `version=dev pid=${oldDaemon} event=spawn`,
      `version=dev pid=${oldDaemon} event=ready`,
      `version=dev pid=${oldDaemon} event=exit code=0`,
      `version=dev pid=${newDaemon} event=spawn`,
      `version=dev pid=${newDaemon} event=ready`,
    ]);

    expect(yield* run("stop")).toEqual({
      code: 0,
      stdout: "stopping pico for <home>\npico stopped\n",
      stderr: "",
    });
    expect(processesOf(home)).toEqual([]);
    expect(launcherStatus(binaries, home)).toMatchObject({
      launcher: null,
      exited: { pid: second?.pid, code: 0 },
    });
    expect(yield* run("stop")).toEqual({
      code: 0,
      stdout: "pico is not running for <home>\n",
      stderr: "",
    });
    const stopped = yield* run("status");
    expect(stopped).toEqual({
      code: 3,
      stdout:
        "pico is not running for <home>\ncurrent: dev\nstaged: none\nlast exit: pico-launcher pid <pid> exited with code 0\n",
      stderr: "",
    });
    // Both locks are free: a launcher takes launcher.lock and its daemon takes daemon.lock.
    const launcher = Bun.spawn([binaries.launcher, "--home", home], {
      stdin: "ignore",
      stdout: "ignore",
      stderr: "ignore",
    });
    while (launcherStatus(binaries, home).launcher?.daemon?.ready !== true) {
      expect(launcher.exitCode).toBeNull();
      yield* Effect.sleep("20 millis");
    }
    expect(launcherStatus(binaries, home).launcher?.pid).toBe(launcher.pid);
    launcher.kill("SIGTERM");
    expect(yield* Effect.promise(() => launcher.exited)).toBe(0);

    expect(yield* exists(`${root}/service-calls`)).toBe(false);
    transcript.push(started, status, again, restarted, stopped);
    return transcript;
  });

describe("pico start, stop, restart and status", () => {
  it.live(
    "start returns once the daemon is ready, a second start starts nothing, restart replaces the daemon, stop leaves no process and frees the home, and none of it calls a service manager or needs pico/server",
    () =>
      Effect.gen(function* () {
        const on = yield* lifecycle("on");
        const off = yield* lifecycle("off");
        expect(off).toEqual(on);
      }).pipe(Effect.scoped),
    180_000,
  );

  it.live(
    "start exits 78 with the daemon's config error when pico.toml is invalid, after one spawn, shows only the output of its own attempt, and leaves nothing running",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const binaries = yield* built;
        const home = yield* installed(root, binaries);
        yield* Effect.addFinalizer(() => leftRunning(binaries, home));
        yield* writeFile(`${home}/user/pico.toml`, "[plugins\n");
        const started = yield* pico(binaries, root, ["--home", home, "start"]);
        expect(started.code).toBe(78);
        expect(started.stdout).toBe(
          `starting pico for ${home}\nwaiting for the daemon to be ready\nstopped waiting\n`,
        );
        expect(started.stderr).toMatch(
          new RegExp(
            `^pico: could not start the daemon: pico-launcher exited with code 78\\npico: the output of pico-launcher since this start, from ${RegExp.escape(`${home}/logs/launcher.log`)}:\\n(?:.*\\n)*pico-daemon: ${RegExp.escape(`${home}/user/pico.toml`)}: .+\\n$`,
            "u",
          ),
        );
        const log = yield* launchLog(home);
        expect(log.filter((line) => line.endsWith("event=spawn"))).toHaveLength(1);
        const again = yield* pico(binaries, root, ["--home", home, "start"]);
        expect(again.code).toBe(78);
        expect(
          again.stderr.split("\n").filter((line) => line.startsWith("pico-daemon:")),
        ).toHaveLength(1);
        expect(log.at(-1)).toMatch(/event=exit code=78$/u);
        expect(processesOf(home)).toEqual([]);
      }).pipe(Effect.scoped),
    60_000,
  );

  it.live(
    "a failed start prints the daemon's error though launcher.log is larger than a whole-file read allows",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const binaries = yield* built;
        const home = yield* installed(root, binaries);
        yield* Effect.addFinalizer(() => leftRunning(binaries, home));
        yield* writeFile(`${home}/user/pico.toml`, "[plugins\n");
        yield* writeFile(`${home}/logs/launcher.log`, "");
        yield* Effect.flatMap(FileSystem.FileSystem, (fs) =>
          fs.truncate(`${home}/logs/launcher.log`, 5 * 1024 ** 3),
        ).pipe(Effect.provide(BunFileSystem.layer));
        const started = yield* pico(binaries, root, ["--home", home, "start"]);
        expect(started.code).toBe(78);
        expect(started.stderr).toMatch(
          new RegExp(`\\npico-daemon: ${RegExp.escape(`${home}/user/pico.toml`)}: .+\\n$`, "u"),
        );
      }).pipe(Effect.scoped),
    60_000,
  );

  it.live(
    "a failed start prints the end of a daemon error line longer than the log tail it reads, marked as cut",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const binaries = yield* built;
        const home = yield* installed(root, binaries);
        yield* Effect.addFinalizer(() => leftRunning(binaries, home));
        yield* writeFile(`${home}/user/pico.toml`, `x = ${"z".repeat(100_000)}\n`);
        const started = yield* pico(binaries, root, ["--home", home, "start"]);
        expect(started.code).toBe(78);
        expect(started.stderr).not.toContain("wrote nothing");
        expect(started.stderr).toMatch(/\n…z{1000,}[^\nz][^\n]*\n$/u);
      }).pipe(Effect.scoped),
    60_000,
  );

  it.live(
    "a launcher that cannot open launcher.log says why on start's stderr",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const binaries = yield* built;
        const home = yield* installed(root, binaries);
        yield* Effect.addFinalizer(() => leftRunning(binaries, home));
        yield* writeFile(`${home}/logs/launcher.log/kept`, "");
        const started = yield* pico(binaries, root, ["--home", home, "start"]);
        expect(started.code).toBe(1);
        expect(started.stderr).toContain(
          `pico-launcher: ${home}/logs/launcher.log: Is a directory`,
        );
        expect(processesOf(home)).toEqual([]);
      }).pipe(Effect.scoped),
    60_000,
  );

  it.live(
    "two starts at once both wait on the one launcher that holds the home",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const binaries = yield* built;
        const home = yield* installed(root, binaries);
        yield* Effect.addFinalizer(() => leftRunning(binaries, home));
        const [a, b] = yield* Effect.all(
          [
            pico(binaries, root, ["--home", home, "start"]),
            pico(binaries, root, ["--home", home, "start"]),
          ],
          { concurrency: 2 },
        );
        expect([a.code, b.code]).toEqual([0, 0]);
        const launcher = launcherStatus(binaries, home).launcher;
        const line = `pico is running: launcher pid ${launcher?.pid}, daemon pid ${launcher?.daemon?.pid}, version dev\n`;
        expect([a.stdout.endsWith(line), b.stdout.endsWith(line)]).toEqual([true, true]);
        expect(
          (yield* launchLog(home)).filter((entry) => entry.endsWith("event=spawn")),
        ).toHaveLength(1);
      }).pipe(Effect.scoped),
    60_000,
  );

  it.live(
    "a start while pico stops waits for the stopping launcher to exit, then starts another and returns once its daemon is ready",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const binaries = yield* built;
        const home = yield* installed(root, binaries, "held-stop");
        yield* Effect.addFinalizer(() => leftRunning(binaries, home));
        expect((yield* pico(binaries, root, ["--home", home, "start"])).code).toBe(0);
        const old = launcherStatus(binaries, home).launcher;
        const stopping = yield* spawned({
          runtime: [binaries.pico],
          args: ["--home", home, "stop"],
          root,
        });
        while (!(yield* exists(`${root}/stopping`))) yield* Effect.sleep("20 millis");
        expect(yield* pico(binaries, root, ["--home", home, "status"])).toEqual({
          code: 0,
          stdout: `pico is stopping for ${home}\nlauncher: pid ${old?.pid}, stopping\nrunning: dev\ncurrent: dev\nstaged: none\n`,
          stderr: "",
        });

        const starting = yield* spawned({
          runtime: [binaries.pico],
          args: ["--home", home, "start"],
          root,
        });
        while (!starting.stdout().includes(" to stop\n")) yield* Effect.sleep("20 millis");
        yield* writeFile(`${root}/stop`, "");
        expect(yield* starting.exited).toBe(0);
        expect(yield* stopping.exited).toBe(0);
        const now = launcherStatus(binaries, home).launcher;
        expect({ stdout: starting.stdout(), stderr: starting.stderr() }).toEqual({
          stdout: `waiting for pico-launcher (pid ${old?.pid}) to stop\nstarting pico for ${home}\nwaiting for the daemon to be ready\npico is running: launcher pid ${now?.pid}, daemon pid ${now?.daemon?.pid}, version dev\n`,
          stderr: "",
        });
        expect(now?.pid).not.toBe(old?.pid);
        expect(now?.daemon?.ready).toBe(true);
      }).pipe(Effect.scoped),
    60_000,
  );

  it.live(
    "stop returns once its launcher has exited, though the daemon takes two seconds to stop",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const binaries = yield* built;
        const home = yield* installed(root, binaries, "slow-stop");
        yield* Effect.addFinalizer(() => leftRunning(binaries, home));
        expect((yield* pico(binaries, root, ["--home", home, "start"])).code).toBe(0);
        const old = launcherStatus(binaries, home).launcher;
        expect(yield* pico(binaries, root, ["--home", home, "stop"])).toEqual({
          code: 0,
          stdout: `stopping pico for ${home}\npico stopped\n`,
          stderr: "",
        });
        expect(yield* exists(`${root}/stopping`)).toBe(true);
        expect(launcherStatus(binaries, home)).toMatchObject({
          launcher: null,
          exited: { pid: old?.pid, code: 0 },
        });
        expect(processesOf(home)).toEqual([]);
      }).pipe(Effect.scoped),
    60_000,
  );

  it.live(
    "stop returns once the launcher it signalled exits, though another launcher takes the home at once",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/home`;
        // The launcher's lock passes from one process to the next with a gap that a real status
        // can land in. This status shows the old launcher while it lives, then the next one at once.
        const old = Bun.spawn(["sleep", "60"], { stdin: "ignore" });
        const next = Bun.spawn(["sleep", "60"], { stdin: "ignore" });
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            old.kill("SIGKILL");
            next.kill("SIGKILL");
          }),
        );
        const launcher = `${root}/pico-launcher`;
        yield* writeFile(
          launcher,
          `#!/bin/sh
pid=${next.pid}
[ -z "$(ps -o stat= -p ${old.pid} | grep -v Z)" ] || pid=${old.pid}
printf '{"current":"dev","previous":null,"staged":null,"running":"dev","launcher":{"pid":%s,"daemon":{"pid":%s,"ready":true},"stopping":false},"exited":null}\\n' $pid $pid
`,
        );
        Bun.spawnSync(["chmod", "+x", launcher]);
        const stopping = yield* spawned({
          args: ["--home", home, "stop"],
          root,
          env: { PICO_LAUNCHER: launcher },
        });

        expect(yield* Effect.timeout(stopping.exited, "15 seconds")).toBe(0);
        expect(stopping.stdout()).toBe(`stopping pico for ${home}\npico stopped\n`);
        expect(yield* Effect.promise(() => old.exited)).not.toBe(0);
        expect(next.exitCode).toBeNull();
      }).pipe(Effect.scoped),
    60_000,
  );

  it.live(
    "run without PICO_LAUNCHER, each command exits 64 naming the variable and starts nothing",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/home`;
        for (const command of ["start", "stop", "restart", "status"]) {
          const run = yield* finished({ args: ["--home", home, command], root });
          expect(run).toEqual({
            code: 64,
            stdout: "",
            stderr: `pico: ${command} needs the path to pico-launcher in PICO_LAUNCHER; run it as \`pico ${command}\`, which sets PICO_LAUNCHER to the pico-launcher beside it\n`,
          });
        }
        expect(yield* exists(home)).toBe(false);
      }),
    60_000,
  );

  it.live(
    "start on a launcher that is still booting reports it starting, waits on it, and exits with the code it quits with",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const binaries = yield* built;
        const home = yield* installed(root, binaries, "held-boot");
        yield* Effect.addFinalizer(() => leftRunning(binaries, home));
        yield* writeFile(`${home}/user/pico.toml`, "[plugins\n");
        const launcher = Bun.spawn([binaries.launcher, "--home", home], {
          stdin: "ignore",
          stdout: "ignore",
          stderr: "ignore",
        });
        let status = launcherStatus(binaries, home);
        while (status.launcher?.daemon == null) {
          yield* Effect.sleep("20 millis");
          status = launcherStatus(binaries, home);
        }
        const booting = yield* pico(binaries, root, ["--home", home, "status"]);
        expect(booting.code).toBe(0);
        expect(booting.stdout).toContain(`daemon: pid ${status.launcher.daemon.pid}, starting\n`);
        const started = yield* spawned({
          runtime: [binaries.pico],
          args: ["--home", home, "start"],
          root,
        });
        while (!started.stdout().includes("ready\n")) yield* Effect.sleep("20 millis");
        yield* writeFile(`${root}/boot`, "");
        expect(yield* started.exited).toBe(78);
        expect(started.stdout()).toBe(
          `pico is already running for ${home} (launcher pid ${launcher.pid})\nwaiting for the daemon to be ready\nstopped waiting\n`,
        );
        expect(started.stderr()).toMatch(
          /^pico: could not start the daemon: pico-launcher exited with code 78\n/u,
        );
        expect(yield* Effect.promise(() => launcher.exited)).toBe(78);
      }).pipe(Effect.scoped),
    60_000,
  );

  it.live(
    "start waiting on a launcher that is killed fails at once, since a killed launcher records no exit code",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const binaries = yield* built;
        const home = yield* installed(root, binaries, "never-ready");
        yield* Effect.addFinalizer(() => leftRunning(binaries, home));
        const launcher = Bun.spawn([binaries.launcher, "--home", home], {
          stdin: "ignore",
          stdout: "ignore",
          stderr: "ignore",
        });
        while (launcherStatus(binaries, home).launcher?.daemon == null)
          yield* Effect.sleep("20 millis");
        const starting = yield* spawned({
          runtime: [binaries.pico],
          args: ["--home", home, "start"],
          root,
        });
        while (!starting.stdout().includes("waiting for the daemon to be ready"))
          yield* Effect.sleep("20 millis");
        launcher.kill("SIGKILL");

        expect(yield* Effect.timeout(starting.exited, "10 seconds")).toBe(1);
        expect(starting.stdout()).toBe(
          `pico is already running for ${home} (launcher pid ${launcher.pid})\nwaiting for the daemon to be ready\nstopped waiting\n`,
        );
        expect(starting.stderr()).toMatch(
          new RegExp(
            `^pico: pico-launcher \\(pid ${launcher.pid}\\) is gone and recorded no exit code\\n`,
            "u",
          ),
        );
      }).pipe(Effect.scoped),
    60_000,
  );

  it.live(
    "start exits with the code of a launcher that has recorded its exit but still holds the home when start looks",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/home`;
        // pico-launcher status reports a launcher that has written its exit record and not yet released
        // its lock as stopping. This one shows none, then such a launcher, then its exit with code 78.
        const launcher = `${root}/pico-launcher`;
        const state = `"current":"dev","previous":null,"staged":null,"running":null`;
        yield* writeFile(
          launcher,
          `#!/bin/sh
[ "$1" = status ] || exit 78
echo >> "${root}/looks"
case $(wc -l < "${root}/looks") in
  *1) echo '{${state},"launcher":null,"exited":null}' ;;
  *2) echo '{${state},"launcher":{"pid":7,"daemon":null,"stopping":true},"exited":null}' ;;
  *) echo '{${state},"launcher":null,"exited":{"pid":7,"code":78}}' ;;
esac
`,
        );
        Bun.spawnSync(["chmod", "+x", launcher]);
        const started = yield* finished({
          args: ["--home", home, "start"],
          root,
          env: { PICO_LAUNCHER: launcher },
        });
        expect(started.code).toBe(78);
        expect(started.stderr).toMatch(
          /^pico: could not start the daemon: pico-launcher exited with code 78\n/u,
        );
      }).pipe(Effect.scoped),
    60_000,
  );

  it.live(
    "start exits with the code of a launcher that fails before it takes the home, and prints what it said",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const binaries = yield* built;
        const home = yield* installed(root, binaries);
        yield* Effect.addFinalizer(() => leftRunning(binaries, home));
        yield* Effect.acquireRelease(
          Effect.sync(() => Bun.spawnSync(["chmod", "0555", `${home}/state`])),
          () => Effect.sync(() => Bun.spawnSync(["chmod", "0755", `${home}/state`])),
        );
        const started = yield* pico(binaries, root, ["--home", home, "start"]);
        expect(started.code).toBe(1);
        expect(started.stderr).toContain(
          `pico: could not start the daemon: pico-launcher exited with code 1\n`,
        );
        expect(started.stderr).toContain(`pico-launcher: ${home}/state/launcher.lock: `);
        expect(processesOf(home)).toEqual([]);
      }).pipe(Effect.scoped),
    60_000,
  );

  it.live(
    "the launcher start leaves behind is in no process of the caller's group, so a signal to that group cannot reach it",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const binaries = yield* built;
        const home = yield* installed(root, binaries);
        yield* Effect.addFinalizer(() => leftRunning(binaries, home));
        const caller = Bun.spawn([binaries.pico, "--home", home, "start"], {
          detached: true,
          stdin: "ignore",
          stdout: "ignore",
          stderr: "ignore",
        });
        expect(yield* Effect.promise(() => caller.exited)).toBe(0);
        expect(launcherStatus(binaries, home).launcher?.daemon?.ready).toBe(true);
        expect(() => process.kill(-caller.pid, 0)).toThrow("ESRCH");
      }).pipe(Effect.scoped),
    60_000,
  );

  it.live(
    "a pico-launcher status failure ends each command with its code and its message",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const binaries = yield* built;
        const home = `${root}/home`;
        yield* writeFile(`${home}/state/launch.json`, "[]");
        for (const command of ["start", "stop", "restart", "status"]) {
          const run = yield* finished({
            args: ["--home", home, command],
            root,
            env: { PICO_LAUNCHER: binaries.launcher },
          });
          expect(run).toEqual({
            code: 78,
            stdout: "",
            stderr: `pico-launcher: ${home}/state/launch.json: [] is not an object\n`,
          });
        }
      }),
    60_000,
  );
});
