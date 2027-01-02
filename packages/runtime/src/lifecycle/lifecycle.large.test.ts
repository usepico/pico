import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as BunServices from "@effect/platform-bun/BunServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as TestClock from "effect/testing/TestClock";
import {
  built,
  homeWith,
  launchLog,
  pathWithServiceManagers,
  processesOf,
  withoutPids,
} from "../../test/lifecycle-process.ts";
import {
  exists,
  finished,
  removed,
  spawned,
  tempDir,
  writeFile,
} from "../../test/runtime-process.ts";
import { start } from "./start.ts";

const running = [
  "starting pico for <home>",
  "waiting for the daemon to be ready",
  "pico is running: launcher pid <pid>, daemon pid <pid>, version dev",
  "",
].join("\n");

// One home through start, a second start, restart and stop, with what each step must show.
const lifecycle = (pluginServer: "on" | "off") =>
  Effect.gen(function* () {
    const { root, home, binaries, run: inHome, status: now } = yield* homeWith(built);
    if (pluginServer === "off")
      yield* writeFile(`${home}/user/pico.toml`, '[plugins."@usepico/server"]\nenabled = false\n');
    const env = { PATH: yield* pathWithServiceManagers(root) };
    const run = (...args: ReadonlyArray<string>) =>
      Effect.map(inHome(args, env), (result) => ({
        code: result.code,
        stdout: withoutPids(result.stdout, home),
        stderr: withoutPids(result.stderr, home),
      }));
    const transcript: unknown[] = [];

    const started = yield* run("start");
    expect(started).toEqual({ code: 0, stdout: running, stderr: "" });
    const first = now();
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
    expect(now().launcher).toEqual(first.launcher);

    const restarted = yield* run("restart");
    expect(restarted).toEqual({
      code: 0,
      stdout: `stopping pico for <home>\npico stopped\n${running}`,
      stderr: "",
    });
    const second = now().launcher;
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
    expect(now()).toMatchObject({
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
    while (now().launcher?.daemon?.ready !== true) {
      expect(launcher.exitCode).toBeNull();
      yield* Effect.sleep("20 millis");
    }
    expect(now().launcher?.pid).toBe(launcher.pid);
    launcher.kill("SIGTERM");
    expect(yield* Effect.promise(() => launcher.exited)).toBe(0);

    expect(yield* exists(`${root}/service-calls`)).toBe(false);
    transcript.push(started, status, again, restarted, stopped);
    return transcript;
  });

describe("usepico start, stop, restart and status", () => {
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
    "start lists each plugin that a problem turned off in the start of the daemon that runs, a line each, and a plugin whose reason spans lines on a line of its own with the reason below, also when pico runs already and after a restart, and none that pico.toml turns off",
    () =>
      Effect.gen(function* () {
        const { home, run } = yield* homeWith(built);
        const packageJson = (folder: string, text: string) =>
          writeFile(`${home}/user/plugins/${folder}/package.json`, text);
        yield* packageJson("asleep", '{ "name": "@me/asleep" }');
        yield* packageJson("bare", '{ "name": "@me/bare" }');
        yield* packageJson("odd", '{ "name": "two\\nlines" }');
        yield* writeFile(`${home}/user/pico.toml`, '[plugins."@me/asleep"]\nenabled = false\n');
        const list = (...args: ReadonlyArray<string>) =>
          Effect.map(run(args), ({ code, stdout }) => {
            const lines = stdout.split("\n");
            const at = lines.findIndex((line) => line.startsWith("pico is running: "));
            return { code, list: lines.slice(at + 1) };
          });
        const bare =
          'package.json: exports["."] must be the path of a .ts or .tsx file in the folder, such as "./src/index.ts"';
        const both = {
          code: 0,
          list: [
            "2 plugins are off:",
            `  @me/bare  ${bare}`,
            "  user/plugins/odd",
            '    package.json: "two',
            '    lines" is not a valid npm package name',
            "",
          ],
        };
        expect(yield* list("start")).toEqual(both);
        expect(yield* list("start")).toEqual(both);
        yield* removed(`${home}/user/plugins/odd`, true);
        expect(yield* list("start")).toEqual(both);
        expect(yield* list("restart")).toEqual({
          code: 0,
          list: ["1 plugin is off:", `  @me/bare  ${bare}`, ""],
        });
        yield* removed(`${home}/user/plugins/bare`, true);
        expect(yield* list("restart")).toEqual({ code: 0, list: [""] });
      }).pipe(Effect.scoped),
    180_000,
  );

  it.live(
    "start exits 79 when the restricted start is refused too, after one normal and one restricted spawn, shows only the output of its own attempts, read from the end of launcher.log however large it is, and leaves nothing running",
    () =>
      Effect.gen(function* () {
        const { home, run } = yield* homeWith(built);
        yield* writeFile(`${home}/user/pico.toml`, "[plugins\n");
        // The store of pico/profiles cannot be opened when its database file is a directory, and the
        // restricted start runs pico/profiles whatever pico.toml says.
        yield* writeFile(`${home}/data/@usepico/profiles/profiles.db/keep`, "");
        const started = yield* run(["start"]);
        expect(started.code).toBe(79);
        expect(started.stdout).toBe(
          `starting pico for ${home}\nwaiting for the daemon to be ready\nstopped waiting\n`,
        );
        expect(started.stderr).toMatch(
          new RegExp(
            `^usepico: could not start the daemon: pico-launcher exited with code 79\\nusepico: the output of pico-launcher since this start, from ${RegExp.escape(`${home}/logs/launcher.log`)}:\\n(?:.*\\n)*pico-daemon:   pico/profiles is on but did not start: .+\\n$`,
            "u",
          ),
        );
        const log = yield* launchLog(home);
        expect(log.filter((line) => line.endsWith("event=spawn"))).toHaveLength(1);
        expect(log.filter((line) => line.endsWith("event=spawn restricted=true"))).toHaveLength(1);
        const again = yield* run(["start"]);
        expect(again.code).toBe(79);
        expect(
          again.stderr.split("\n").filter((line) => line.startsWith("pico-daemon:")),
        ).toHaveLength(2);
        expect(log.at(-1)).toMatch(/event=exit code=79$/u);
        yield* Effect.flatMap(FileSystem.FileSystem, (fs) =>
          fs.truncate(`${home}/logs/launcher.log`, 5 * 1024 ** 3),
        ).pipe(Effect.provide(BunFileSystem.layer));
        const large = yield* run(["start"]);
        expect(large.code).toBe(79);
        expect(large.stderr).toMatch(
          new RegExp(`\\npico-daemon:   pico/profiles is on but did not start: .+\\n$`, "u"),
        );
        expect(processesOf(home)).toEqual([]);
      }).pipe(Effect.scoped),
    60_000,
  );

  // A launcher that appends what `writes` prints to launcher.log when started and then exits 78.
  const failingLauncher = (root: string, home: string, writes: string) =>
    Effect.gen(function* () {
      const state = `"current":"dev","previous":null,"staged":null,"running":null`;
      const launcher = `${root}/pico-launcher`;
      yield* writeFile(
        launcher,
        `#!/bin/sh
if [ "$1" = status ]; then
  if [ -e "${root}/ran" ]; then echo '{${state},"launcher":null,"exited":{"pid":7,"code":78}}'
  else echo '{${state},"launcher":null,"exited":null}'; fi
else
  mkdir -p "${home}/logs"
  { ${writes}; } >> "${home}/logs/launcher.log"
  touch "${root}/ran"
  exit 78
fi
`,
      );
      Bun.spawnSync(["chmod", "+x", launcher]);
      return yield* finished({
        args: ["--home", home, "start"],
        root,
        env: { PICO_LAUNCHER: launcher },
      });
    });

  it.live(
    "start marks a line of launcher.log that is longer than the end it reads as cut",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const started = yield* failingLauncher(
          root,
          `${root}/home`,
          `printf 'pico-daemon: x = '; head -c 100000 /dev/zero | tr '\\0' z; echo '!'`,
        );
        expect(started.code).toBe(78);
        expect(started.stderr).not.toContain("wrote nothing");
        expect(started.stderr).toMatch(/\n…z{1000,}[^\nz][^\n]*\n$/u);
      }).pipe(Effect.scoped),
    60_000,
  );

  it.live(
    "start shows the lines launcher.log gained since it began, not those of an earlier start",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/home`;
        yield* writeFile(`${home}/logs/launcher.log`, "pico-daemon: an earlier start\n");
        const started = yield* failingLauncher(root, home, "echo 'pico-daemon: this start'");
        expect(started.code).toBe(78);
        expect(started.stderr).toContain("pico-daemon: this start\n");
        expect(started.stderr).not.toContain("an earlier start");
      }).pipe(Effect.scoped),
    60_000,
  );

  it.live(
    "a launcher that cannot open launcher.log says why on start's stderr",
    () =>
      Effect.gen(function* () {
        const { home, run } = yield* homeWith(built);
        yield* writeFile(`${home}/logs/launcher.log/kept`, "");
        const started = yield* run(["start"]);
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
        const { home, run, status } = yield* homeWith(built);
        const [a, b] = yield* Effect.all([run(["start"]), run(["start"])], { concurrency: 2 });
        expect([a.code, b.code]).toEqual([0, 0]);
        const launcher = status().launcher;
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
        const { root, home, binaries, run, status } = yield* homeWith(built, "held-stop");
        expect((yield* run(["start"])).code).toBe(0);
        const old = status().launcher;
        const stopping = yield* spawned({
          runtime: [binaries.pico],
          args: ["--home", home, "stop"],
          root,
        });
        while (!(yield* exists(`${root}/stopping`))) yield* Effect.sleep("20 millis");
        expect(yield* run(["status"])).toEqual({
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
        const now = status().launcher;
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
        const { root, home, run, status } = yield* homeWith(built, "slow-stop");
        expect((yield* run(["start"])).code).toBe(0);
        const old = status().launcher;
        expect(yield* run(["stop"])).toEqual({
          code: 0,
          stdout: `stopping pico for ${home}\npico stopped\n`,
          stderr: "",
        });
        expect(yield* exists(`${root}/stopping`)).toBe(true);
        expect(status()).toMatchObject({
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
printf '{"current":"dev","previous":null,"staged":null,"running":"dev","launcher":{"pid":%s,"daemon":{"pid":%s,"ready":true},"failures":[],"stopping":false},"exited":null}\\n' $pid $pid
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
        for (const [command, ...rest] of [
          ["start"],
          ["stop"],
          ["restart"],
          ["status"],
          ["update", "--checkout", root],
        ] as const) {
          const run = yield* finished({ args: ["--home", home, command, ...rest], root });
          expect(run).toEqual({
            code: 64,
            stdout: "",
            stderr: `usepico: ${command} needs the path to pico-launcher in PICO_LAUNCHER; run it as \`usepico ${command}\`, which sets PICO_LAUNCHER to the pico-launcher beside it\n`,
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
        const { root, home, binaries, run, status } = yield* homeWith(built, "held-boot");
        yield* writeFile(`${home}/data/@usepico/profiles/profiles.db/keep`, "");
        const launcher = Bun.spawn([binaries.launcher, "--home", home], {
          stdin: "ignore",
          stdout: "ignore",
          stderr: "ignore",
        });
        let now = status();
        while (now.launcher?.daemon == null) {
          yield* Effect.sleep("20 millis");
          now = status();
        }
        const booting = yield* run(["status"]);
        expect(booting.code).toBe(0);
        expect(booting.stdout).toContain(`daemon: pid ${now.launcher.daemon.pid}, starting\n`);
        const started = yield* spawned({
          runtime: [binaries.pico],
          args: ["--home", home, "start"],
          root,
        });
        while (!started.stdout().includes("ready\n")) yield* Effect.sleep("20 millis");
        yield* writeFile(`${root}/boot`, "");
        expect(yield* started.exited).toBe(79);
        expect(started.stdout()).toBe(
          `pico is already running for ${home} (launcher pid ${launcher.pid})\nwaiting for the daemon to be ready\nstopped waiting\n`,
        );
        expect(started.stderr()).toMatch(
          /^usepico: could not start the daemon: pico-launcher exited with code 79\n/u,
        );
        expect(yield* Effect.promise(() => launcher.exited)).toBe(79);
      }).pipe(Effect.scoped),
    60_000,
  );

  it.live(
    "start waiting on a launcher that is killed fails at once, since a killed launcher records no exit code",
    () =>
      Effect.gen(function* () {
        const { root, home, binaries, status } = yield* homeWith(built, "never-ready");
        const launcher = Bun.spawn([binaries.launcher, "--home", home], {
          stdin: "ignore",
          stdout: "ignore",
          stderr: "ignore",
        });
        while (status().launcher?.daemon == null) yield* Effect.sleep("20 millis");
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
            `^usepico: pico-launcher \\(pid ${launcher.pid}\\) is gone and recorded no exit code\\n`,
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
  *2) echo '{${state},"launcher":{"pid":7,"daemon":null,"failures":[],"stopping":true},"exited":null}' ;;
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
          /^usepico: could not start the daemon: pico-launcher exited with code 78\n/u,
        );
      }).pipe(Effect.scoped),
    60_000,
  );

  it.live(
    "start exits with the code of a launcher that fails before it takes the home, and prints what it said",
    () =>
      Effect.gen(function* () {
        const { home, run } = yield* homeWith(built);
        yield* Effect.acquireRelease(
          Effect.sync(() => Bun.spawnSync(["chmod", "0555", `${home}/state`])),
          () => Effect.sync(() => Bun.spawnSync(["chmod", "0755", `${home}/state`])),
        );
        const started = yield* run(["start"]);
        expect(started.code).toBe(1);
        expect(started.stderr).toContain(
          `usepico: could not start the daemon: pico-launcher exited with code 1\n`,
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
        const { home, binaries, status } = yield* homeWith(built);
        const caller = Bun.spawn([binaries.pico, "--home", home, "start"], {
          detached: true,
          stdin: "ignore",
          stdout: "ignore",
          stderr: "ignore",
        });
        expect(yield* Effect.promise(() => caller.exited)).toBe(0);
        expect(status().launcher?.daemon?.ready).toBe(true);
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

// `usepico start` against a stub pico-launcher whose status the test writes, on a clock the test moves.
describe("how long usepico start waits for the daemon", () => {
  const failed = {
    restricted: false,
    at: "2027-01-01T00:00:00.000Z",
    ended: "exited with code 1 before it was ready",
    code: 1,
    lines: [],
  };

  const stubbed = Effect.gen(function* () {
    const root = yield* tempDir;
    const launcher = `${root}/pico-launcher`;
    yield* writeFile(
      launcher,
      `#!/bin/sh
echo >> "${root}/looks"
looks=$(wc -l < "${root}/looks" | tr -d ' ')
sed "s/LOOK/$looks/" "${root}/status.json"
`,
    );
    Bun.spawnSync(["chmod", "+x", launcher]);
    const show = (fields: {
      readonly pid?: number | "LOOK";
      readonly ready?: boolean;
      readonly staged?: ReadonlyArray<object> | null;
      readonly launcherFailures?: ReadonlyArray<object>;
    }) =>
      writeFile(
        `${root}/status.json`,
        JSON.stringify({
          current: "v1",
          previous: null,
          staged: fields.staged == null ? null : { version: "v2", failures: fields.staged },
          running: "v1",
          launcher: {
            pid: fields.pid ?? 7,
            daemon: fields.ready === true ? { pid: 8, ready: true } : null,
            failures: fields.launcherFailures ?? [],
            stopping: false,
          },
          exited: null,
        }).replace('"LOOK"', "LOOK"),
      );
    const looks = () => {
      const text = Bun.spawnSync(["cat", `${root}/looks`]).stdout.toString();
      return text.split("\n").length - 1;
    };
    let outcome: { readonly code: number } | "waiting" | "ready" = "waiting";
    const begin = start({ home: `${root}/home`, launcher }).pipe(
      Effect.match({
        onSuccess: () => {
          outcome = "ready";
        },
        onFailure: (error) => {
          outcome = { code: error.code };
        },
      }),
      Effect.provide(BunServices.layer),
      Effect.forkChild,
    );
    // The clock moves 5 seconds, and the wait that it wakes looks at the status once.
    const tick = Effect.gen(function* () {
      const before = looks();
      yield* TestClock.adjust("5 seconds");
      for (let waited = 0; waited < 200 && outcome === "waiting" && looks() === before; waited++)
        yield* Effect.promise(() => Bun.sleep(10));
    });
    const ticks = (seconds: number) =>
      Effect.forEach(Array.from({ length: seconds / 5 }), () => tick, { discard: true });
    return { show, begin, ticks, outcome: () => outcome };
  });

  it.effect(
    "goes on past two minutes when a start failed in between, and ends once the daemon is ready",
    () =>
      Effect.gen(function* () {
        const { show, begin, ticks, outcome } = yield* stubbed;
        yield* show({ staged: [] });
        yield* begin;
        yield* ticks(100);
        expect(outcome()).toBe("waiting");
        yield* show({ staged: [failed] });
        yield* ticks(100);
        expect(outcome()).toBe("waiting");
        yield* show({ staged: [failed], ready: true });
        yield* ticks(10);
        expect(outcome()).toBe("ready");
      }).pipe(Effect.scoped),
    60_000,
  );

  it.effect(
    "ends with exit 1 once the restricted start of the current version failed",
    () =>
      Effect.gen(function* () {
        const { show, begin, ticks, outcome } = yield* stubbed;
        yield* show({ launcherFailures: [failed, failed, { ...failed, restricted: true }] });
        yield* begin;
        yield* ticks(15);
        expect(outcome()).toEqual({ code: 1 });
      }).pipe(Effect.scoped),
    60_000,
  );

  it.effect(
    "ends after two minutes when another launcher takes the home on every look and nothing starts",
    () =>
      Effect.gen(function* () {
        const { show, begin, ticks, outcome } = yield* stubbed;
        yield* show({ pid: "LOOK" });
        yield* begin;
        yield* ticks(100);
        expect(outcome()).toBe("waiting");
        yield* ticks(40);
        expect(outcome()).toEqual({ code: 1 });
      }).pipe(Effect.scoped),
    60_000,
  );
});
