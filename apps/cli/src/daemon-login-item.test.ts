import { describe, expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import { cliMain, daemonFileOf, homeWith, spawned, until } from "../test/processes.ts";
import { modelsOffAtBoot } from "../test/models-off.ts";
import {
  checkout,
  fakeLaunchd,
  runIn,
  statusOf,
  supervisorBinary,
  supervisorOn,
} from "../test/supervisor.ts";

const realPath = (path: string) =>
  Effect.promise(async () => (await Bun.$`realpath ${path}`.text()).trim());

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

const place = (home: { readonly root: string; readonly home: string }) =>
  Effect.gen(function* () {
    yield* Effect.promise(() => Bun.write(`${home.home}/user/.made`, ""));
    const real = yield* realPath(home.home);
    const digest = new Bun.CryptoHasher("sha256").update(real).digest("hex").slice(0, 12);
    const label = `dev.pico.agent.supervisor.${digest}`;
    const uid = process.getuid?.() ?? 0;
    return {
      real,
      label,
      uid,
      plist: `${home.root}/Library/LaunchAgents/${label}.plist`,
      service: `gui/${uid}/${label}`,
      checkout: yield* realPath(checkout),
    };
  });

const supervisorPid = (status: string) => Number(/^supervisor: pid (\d+)$/mu.exec(status)?.[1]);

const writeToml = (home: { readonly home: string }, text: string) =>
  Effect.promise(() => Bun.write(`${home.home}/user/pico.toml`, text));

const refusedPort = () => {
  const closed = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data: () => {} } });
  const port = closed.port;
  closed.stop(true);
  return port;
};

describe.runIf(process.platform === "darwin")("pico-agent daemon start and stop", () => {
  it.live(
    "start writes the plist and bootstraps it, waits for the daemon and prints it; a second start leaves the job alone; stop boots it out, waits for the supervisor and removes the plist",
    () =>
      Effect.gen(function* () {
        yield* supervisorBinary;
        const home = yield* homeWith([]);
        const launchd = yield* fakeLaunchd(home.root);
        const at = yield* place(home);
        const daemon = runIn(home, launchd.env);

        const started = yield* daemon.run("start");
        const log = yield* Effect.promise(() =>
          Bun.file(`${at.real}/state/supervisor/launchd.log`).text().catch(String),
        );
        expect(started.code, `${started.stderr}\nlaunchd.log:\n${log}`).toBe(0);
        const file = yield* daemonFileOf(home.home);
        const up = [
          `the daemon is up: pid ${file.pid}, ws://127.0.0.1:${file.port}/rpc`,
          "off at boot:",
          ...modelsOffAtBoot,
          "",
        ].join("\n");
        expect(started).toStrictEqual({
          code: 0,
          stdout: `loaded ${at.label} from ${at.plist}\n${up}`,
          stderr: "",
        });
        expect(yield* launchd.changes).toStrictEqual([`bootstrap gui/${at.uid} ${at.plist}`]);
        expect(
          yield* Effect.promise(() =>
            Array.fromAsync(
              new Bun.Glob("*").scan({
                cwd: `${home.root}/Library/LaunchAgents`,
                dot: true,
                onlyFiles: false,
              }),
            ),
          ),
        ).toStrictEqual([`${at.label}.plist`]);
        const bun = process.execPath;
        const path = `${bun.slice(0, bun.lastIndexOf("/"))}:/opt/homebrew/bin:/usr/local/bin:${home.root}/.local/bin:${home.root}/.cargo/bin:${home.root}/.bun/bin:/usr/bin:/bin:/usr/sbin:/sbin`;
        expect(yield* Effect.promise(() => Bun.file(at.plist).text()))
          .toBe(`<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${at.label}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${at.checkout}/target/release/pico-supervisor</string>
    <string>run</string>
    <string>--home</string>
    <string>${at.real}</string>
    <string>--</string>
    <string>${bun}</string>
    <string>--no-install</string>
    <string>${at.checkout}/apps/daemon/src/main.ts</string>
    <string>--home</string>
    <string>${at.real}</string>
  </array>
  <key>WorkingDirectory</key>
  <string>${at.checkout}</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>HOME</key>
    <string>${home.root}</string>
    <key>PICO_HOME</key>
    <string>${at.real}</string>
    <key>PATH</key>
    <string>${path}</string>
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <dict>
    <key>SuccessfulExit</key>
    <false/>
  </dict>
  <key>ExitTimeOut</key>
  <integer>20</integer>
  <key>ProcessType</key>
  <string>Interactive</string>
  <key>StandardOutPath</key>
  <string>${at.real}/state/supervisor/launchd.log</string>
  <key>StandardErrorPath</key>
  <string>${at.real}/state/supervisor/launchd.log</string>
</dict>
</plist>
`);
        const status = yield* statusOf(home, launchd.env);
        const supervisor = supervisorPid(status);
        expect(status).toContain(
          `\nlogin item: loaded, launchd runs pid ${supervisor} (${at.label})\nsupervisor: pid ${supervisor}\n`,
        );

        expect(yield* daemon.run("start")).toStrictEqual({
          code: 0,
          stdout: `${at.label} already runs the supervisor, pid ${supervisor}\n${up}`,
          stderr: "",
        });
        yield* Effect.promise(() => Bun.write(at.plist, "<plist/>\n"));
        expect((yield* daemon.run("start")).stdout).toBe(
          `${at.label} already runs the supervisor, pid ${supervisor}\nwarning: ${at.plist} changed on disk; run pico-agent daemon stop, then pico-agent daemon start, to load it\n${up}`,
        );

        expect(yield* daemon.run("stop")).toStrictEqual({
          code: 0,
          stdout: `stopped pico on ${home.home}: unloaded ${at.label}, and its supervisor, pid ${supervisor}, exited\n`,
          stderr: "",
        });
        expect([alive(supervisor), alive(file.pid)]).toStrictEqual([false, false]);
        expect(yield* Effect.promise(() => Bun.file(at.plist).exists())).toBe(false);
        expect(yield* launchd.changes).toStrictEqual([
          `bootstrap gui/${at.uid} ${at.plist}`,
          `bootout ${at.service}`,
        ]);
        expect(yield* daemon.run("stop")).toStrictEqual({
          code: 0,
          stdout: `nothing to stop: no login item is loaded for ${home.home}\n`,
          stderr: "",
        });
      }),
    90_000,
  );

  it.live(
    "start writes a PATH that lists the directory holding bun once when bun runs from ~/.bun/bin",
    () =>
      Effect.gen(function* () {
        yield* supervisorBinary;
        const home = yield* homeWith([]);
        const launchd = yield* fakeLaunchd(home.root);
        const at = yield* place(home);
        const userHome = yield* realPath(home.root);
        const bun = `${userHome}/.bun/bin/bun`;
        yield* Effect.promise(async () => {
          await Bun.$`mkdir -p ${userHome}/.bun/bin`;
          if ((await Bun.$`ln ${process.execPath} ${bun}`.nothrow().quiet()).exitCode !== 0)
            await Bun.$`cp ${process.execPath} ${bun}`;
        });
        yield* launchd.refuse;
        const start = yield* spawned(
          [bun, "--no-install", cliMain, "daemon", "start", "--home", home.home],
          home.root,
          { ...launchd.env, HOME: userHome },
        );
        expect(yield* start.exited).toBe(1);
        const plist = `${userHome}/Library/LaunchAgents/${at.label}.plist`;
        expect(yield* Effect.promise(() => Bun.file(plist).text())).toContain(
          `<key>PATH</key>\n    <string>${userHome}/.bun/bin:/opt/homebrew/bin:/usr/local/bin:${userHome}/.local/bin:${userHome}/.cargo/bin:/usr/bin:/bin:/usr/sbin:/sbin</string>\n`,
        );
      }),
    90_000,
  );

  it.live(
    "start kickstarts a loaded job that is not running, refuses a supervisor that launchd did not start, and exits 1 when launchctl refuses",
    () =>
      Effect.gen(function* () {
        yield* supervisorBinary;
        const home = yield* homeWith([]);
        const launchd = yield* fakeLaunchd(home.root);
        const at = yield* place(home);
        const daemon = runIn(home, launchd.env);
        expect((yield* daemon.run("start")).code).toBe(0);
        const first = supervisorPid(yield* statusOf(home, launchd.env));
        process.kill(-first, "SIGKILL");
        yield* Effect.promise(() => Bun.write(at.plist, "<plist/>\n"));
        const restarted = yield* daemon.run("start");
        expect(restarted).toMatchObject({ code: 0, stderr: "" });
        expect(restarted.stdout).toMatch(
          new RegExp(
            `^started ${at.label}\\nwarning: ${at.plist} changed on disk; run pico-agent daemon stop, then pico-agent daemon start, to load it\\nthe daemon is up: `,
            "u",
          ),
        );
        expect(yield* launchd.calls).toContain(`\nkickstart ${at.service}\n`);
        expect((yield* daemon.run("stop")).code).toBe(0);

        const byHand = yield* supervisorOn(home, launchd.env);
        const before = yield* launchd.calls;
        expect(yield* daemon.run("start")).toStrictEqual({
          code: 1,
          stdout: "",
          stderr: `pico-agent: the login item was not started: a supervisor that launchd did not start runs on ${home.home}, pid ${byHand.pid}; stop it, then run pico-agent daemon start again\n`,
        });
        expect(yield* launchd.calls).toBe(`${before}print ${at.service}\n`);
        yield* byHand.signal("SIGTERM");
        expect(yield* byHand.exited).toBe(0);

        yield* launchd.refuse;
        expect(yield* daemon.run("start")).toStrictEqual({
          code: 1,
          stdout: "",
          stderr: `pico-agent: launchd refused: launchctl bootstrap gui/${at.uid} ${at.plist} exited with 5: Bootstrap failed: 5: Input/output error\n`,
        });
      }),
    90_000,
  );

  it.live(
    "start whose bootstrap launchd refuses because another start loaded the job after this one looked carries on with the loaded job and warns of no changed plist",
    () =>
      Effect.gen(function* () {
        yield* supervisorBinary;
        const home = yield* homeWith([]);
        const launchd = yield* fakeLaunchd(home.root);
        const at = yield* place(home);
        const daemon = runIn(home, launchd.env);
        expect((yield* daemon.run("start")).code).toBe(0);
        process.kill(-supervisorPid(yield* statusOf(home, launchd.env)), "SIGKILL");
        yield* Effect.promise(() => Bun.write(at.plist, "<plist/>\n"));

        yield* launchd.hideOnce;
        const raced = yield* daemon.run("start");
        expect(raced).toMatchObject({ code: 0, stderr: "" });
        expect(raced.stdout).toMatch(new RegExp(`^started ${at.label}\\nthe daemon is up: `, "u"));
        expect(yield* launchd.changes).toStrictEqual([
          `bootstrap gui/${at.uid} ${at.plist}`,
          `bootstrap gui/${at.uid} ${at.plist}`,
          `kickstart ${at.service}`,
        ]);
        expect((yield* daemon.run("stop")).code).toBe(0);
      }),
    90_000,
  );

  it.live(
    "start unloads the login item and removes its plist when the supervisor launchd runs exits before it answers, as one does while a frozen supervisor that launchd did not start holds the home",
    () =>
      Effect.gen(function* () {
        yield* supervisorBinary;
        const home = yield* homeWith([]);
        const launchd = yield* fakeLaunchd(home.root);
        const at = yield* place(home);
        const frozen = yield* supervisorOn(home, launchd.env);
        yield* frozen.signal("SIGSTOP");
        yield* Effect.promise(() =>
          Bun.write(`${at.real}/state/supervisor/launchd.log`, "a line from an earlier run\n"),
        );

        expect(yield* runIn(home, launchd.env).run("start")).toStrictEqual({
          code: 1,
          stdout: `loaded ${at.label} from ${at.plist}\n`,
          stderr: [
            `pico-agent: the login item was not started: the supervisor that launchd ran exited before it answered; unloaded ${at.label} and removed ${at.plist}`,
            `${home.home}/state/supervisor/launchd.log ends with:`,
            `  pico-supervisor: did not start: another supervisor runs on ${at.real}; its control.json names pid ${frozen.pid}`,
            "",
          ].join("\n"),
        });
        expect(yield* launchd.changes).toStrictEqual([
          `bootstrap gui/${at.uid} ${at.plist}`,
          `bootout ${at.service}`,
        ]);
        expect(yield* Effect.promise(() => Bun.file(at.plist).exists())).toBe(false);
        yield* frozen.signal("SIGCONT");
      }),
    90_000,
  );

  it.live(
    "start does not take the answer of a supervisor that launchd did not start, as from a frozen one that resumes while start waits, and unloads the login item whose own supervisor exited",
    () =>
      Effect.gen(function* () {
        yield* supervisorBinary;
        const home = yield* homeWith([]);
        const launchd = yield* fakeLaunchd(home.root);
        const at = yield* place(home);
        const holder = yield* supervisorOn(home, launchd.env);
        yield* holder.signal("SIGSTOP");
        const start = yield* runIn(home, launchd.env).agent("start");
        yield* until(
          Effect.map(launchd.calls, (calls) => calls.includes("\nbootstrap ")),
          "start to bootstrap the login item",
        );
        yield* holder.signal("SIGCONT");
        expect(yield* start.exited).toBe(1);
        expect(start.stderr()).toContain(
          `pico-agent: the login item was not started: the supervisor that launchd ran exited before it answered; unloaded ${at.label} and removed ${at.plist}\n`,
        );
        expect(yield* launchd.changes).toStrictEqual([
          `bootstrap gui/${at.uid} ${at.plist}`,
          `bootout ${at.service}`,
        ]);
        expect(yield* Effect.promise(() => Bun.file(at.plist).exists())).toBe(false);
        expect((yield* statusOf(home, launchd.env)).split("\n")[2]).toBe(
          `supervisor: pid ${holder.pid}`,
        );
      }),
    90_000,
  );

  it.live(
    "when launchd runs a supervisor that does not answer, status and restart name its pid and how to replace it, start gives up 15s after it first asked, and start unloads the login item when that supervisor exits while start waits",
    () =>
      Effect.gen(function* () {
        yield* supervisorBinary;
        const home = yield* homeWith([]);
        const launchd = yield* fakeLaunchd(home.root);
        const at = yield* place(home);
        const daemon = runIn(home, launchd.env);
        const silent = yield* spawned(["sleep", "600"], home.root);
        yield* launchd.loadedRunning(at.label, silent.pid);
        const control = `${home.home}/state/supervisor/control.json`;
        const replace = "replace it with pico-agent daemon stop, then pico-agent daemon start";
        const unanswered = `pico-agent: no supervisor answers on ${home.home}: there is no ${control}; launchd runs pid ${silent.pid} for the login item: ${replace}\n`;
        expect(yield* daemon.run("status")).toStrictEqual({
          code: 69,
          stdout: `home: ${home.home}\nlogin item: loaded, launchd runs pid ${silent.pid} (${at.label})\n`,
          stderr: unanswered,
        });
        expect(yield* daemon.run("restart")).toStrictEqual({
          code: 69,
          stdout: "",
          stderr: unanswered,
        });

        const frozen = yield* Effect.acquireRelease(
          Effect.sync(() =>
            Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data: () => {} } }),
          ),
          (server) => Effect.sync(() => server.stop(true)),
        );
        yield* Effect.promise(() =>
          Bun.write(control, `{"port":${frozen.port},"token":"stale","pid":${silent.pid}}`),
        );
        const runs = `${at.label} already runs the supervisor, pid ${silent.pid}\n`;
        const since = yield* Clock.currentTimeMillis;
        expect(yield* daemon.run("start")).toStrictEqual({
          code: 1,
          stdout: `${runs}warning: ${at.plist} changed on disk; run pico-agent daemon stop, then pico-agent daemon start, to load it\n`,
          stderr: `pico-agent: the supervisor that launchd runs for ${home.home}, pid ${silent.pid}, did not answer within 15s: no answer within 3s; ${replace}\n`,
        });
        expect((yield* Clock.currentTimeMillis) - since).toBeLessThan(17_000);
        expect(yield* launchd.changes).toStrictEqual([]);

        yield* Effect.promise(() => Bun.file(control).delete());
        const polls = (yield* launchd.calls).split("\n").length;
        const waiting = yield* daemon.agent("start");
        yield* until(
          Effect.map(launchd.calls, (calls) => calls.split("\n").length >= polls + 2),
          "start to poll launchd while it waits",
        );
        yield* silent.signal("SIGKILL");
        expect(yield* waiting.exited).toBe(1);
        expect(waiting.stdout()).toBe(runs);
        expect(waiting.stderr()).toBe(
          `pico-agent: the login item was not started: the supervisor that launchd ran exited before it answered; unloaded ${at.label} and removed ${at.plist}\n`,
        );
        expect(yield* launchd.changes).toStrictEqual([`bootout ${at.service}`]);
        expect(yield* Effect.promise(() => Bun.file(at.plist).exists())).toBe(false);
      }),
    90_000,
  );

  it.live(
    "restart does what start does when no supervisor answers and no login item is loaded, then restarts through the supervisor it started",
    () =>
      Effect.gen(function* () {
        yield* supervisorBinary;
        const home = yield* homeWith([]);
        const launchd = yield* fakeLaunchd(home.root);
        const at = yield* place(home);
        const daemon = runIn(home, launchd.env);

        const started = yield* daemon.run("restart");
        const first = yield* daemonFileOf(home.home);
        expect(started).toStrictEqual({
          code: 0,
          stdout: [
            `no login item is loaded for ${home.home}, starting it`,
            `loaded ${at.label} from ${at.plist}`,
            `the daemon is up: pid ${first.pid}, ws://127.0.0.1:${first.port}/rpc`,
            "off at boot:",
            ...modelsOffAtBoot,
            "",
          ].join("\n"),
          stderr: "",
        });
        expect(yield* Effect.promise(() => Bun.file(at.plist).exists())).toBe(true);
        expect(yield* launchd.changes).toStrictEqual([`bootstrap gui/${at.uid} ${at.plist}`]);

        const restarted = yield* daemon.run("restart");
        const second = yield* daemonFileOf(home.home);
        expect(restarted).toStrictEqual({
          code: 0,
          stdout: [
            `the daemon is up: pid ${second.pid}, ws://127.0.0.1:${second.port}/rpc`,
            "off at boot:",
            ...modelsOffAtBoot,
            "",
          ].join("\n"),
          stderr: "",
        });
        expect(second.pid).not.toBe(first.pid);
        const status = yield* statusOf(home, launchd.env);
        expect(status).toContain(
          `\nlogin item: loaded, launchd runs pid ${supervisorPid(status)} (${at.label})\n`,
        );
        expect(status).toContain("\nlaunches: 2, recent failures: 0\n");
      }),
    90_000,
  );

  it.live(
    "restart says it starts the daemon before it does what start does, so a start that fails shows it; the login item stays loaded, and a restart after the fix brings the daemon up",
    () =>
      Effect.gen(function* () {
        yield* supervisorBinary;
        const home = yield* homeWith([]);
        const launchd = yield* fakeLaunchd(home.root);
        const at = yield* place(home);
        const daemon = runIn(home, launchd.env);
        const blocked = `${home.home}/data/config`;
        yield* Effect.promise(() =>
          Bun.write(blocked, "a file where pico/config keeps its data\n"),
        );

        const failed = yield* daemon.run("restart");
        expect(failed).toMatchObject({
          code: 1,
          stdout: `no login item is loaded for ${home.home}, starting it\nloaded ${at.label} from ${at.plist}\n`,
        });
        expect(failed.stderr).toContain(
          ["pico-agent: the daemon of launch 1 did not start:", "  supervisor: pid "].join("\n"),
        );
        expect(failed.stderr).toContain(
          "\n  last failure: launch 1: exited with code 1 before it was ready\n",
        );
        expect(yield* launchd.changes).toStrictEqual([`bootstrap gui/${at.uid} ${at.plist}`]);

        yield* Effect.promise(() => Bun.$`rm ${blocked}`.quiet());
        const fixed = yield* daemon.run("restart");
        const file = yield* daemonFileOf(home.home);
        expect(fixed).toStrictEqual({
          code: 0,
          stdout: [
            `the daemon is up: pid ${file.pid}, ws://127.0.0.1:${file.port}/rpc`,
            "off at boot:",
            ...modelsOffAtBoot,
            "",
          ].join("\n"),
          stderr: "",
        });
        expect(yield* launchd.changes).toStrictEqual([`bootstrap gui/${at.uid} ${at.plist}`]);
      }),
    90_000,
  );

  it.live(
    "restart with no supervisor and no loaded login item refuses a pico.toml that does not parse before it touches launchd, then does what start does over a stale control.json",
    () =>
      Effect.gen(function* () {
        yield* supervisorBinary;
        const home = yield* homeWith([]);
        const launchd = yield* fakeLaunchd(home.root);
        const at = yield* place(home);
        const daemon = runIn(home, launchd.env);
        yield* Effect.promise(() =>
          Bun.write(
            `${home.home}/state/supervisor/control.json`,
            `{"port":${refusedPort()},"token":"stale","pid":4242}`,
          ),
        );
        yield* writeToml(home, '[plugins."acme/notes"]\nenabled = tru\n');

        expect(yield* daemon.run("restart")).toStrictEqual({
          code: 1,
          stdout: "",
          stderr: [
            `pico-agent: the daemon was not restarted: ${home.home}/user/pico.toml:2:14: Invalid value 'tru'`,
            "  2 | enabled = tru",
            "    |              ^",
            "",
          ].join("\n"),
        });
        expect(yield* launchd.calls).toBe("");
        expect(yield* Effect.promise(() => Bun.file(at.plist).exists())).toBe(false);

        yield* writeToml(home, "");
        const started = yield* daemon.run("restart");
        const file = yield* daemonFileOf(home.home);
        expect(started).toStrictEqual({
          code: 0,
          stdout: [
            `no login item is loaded for ${home.home}, starting it`,
            `loaded ${at.label} from ${at.plist}`,
            `the daemon is up: pid ${file.pid}, ws://127.0.0.1:${file.port}/rpc`,
            "off at boot:",
            ...modelsOffAtBoot,
            "",
          ].join("\n"),
          stderr: "",
        });
        expect(yield* launchd.changes).toStrictEqual([`bootstrap gui/${at.uid} ${at.plist}`]);
      }),
    90_000,
  );

  it.live(
    "start exits 69 when the daemon it finds up does not answer plugins_list, and status and stop when launchctl does not finish",
    () =>
      Effect.gen(function* () {
        yield* supervisorBinary;
        const home = yield* homeWith([]);
        const launchd = yield* fakeLaunchd(home.root);
        const at = yield* place(home);
        const daemon = runIn(home, launchd.env);
        expect((yield* daemon.run("start")).code).toBe(0);
        const frozen = yield* daemonFileOf(home.home);
        process.kill(frozen.pid, "SIGSTOP");
        const url = `ws://127.0.0.1:${frozen.port}/rpc`;
        expect(yield* daemon.run("start")).toMatchObject({
          code: 69,
          stderr: `pico-agent: the daemon did not answer plugins_list within 5s: the supervisor reports it up at ${url}, pid ${frozen.pid}; restart it with pico-agent daemon restart\n`,
        });
        process.kill(frozen.pid, "SIGCONT");

        yield* launchd.hang;
        const status = yield* daemon.agent("status");
        const stop = yield* daemon.agent("stop");
        expect(yield* stop.exited).toBe(69);
        expect(stop.stderr()).toBe(
          `pico-agent: launchd did not answer: launchctl print ${at.service} did not finish within 10s\n`,
        );
        expect(yield* status.exited).toBe(0);
        expect(status.stdout()).toContain(
          `\nlogin item: unknown: launchd did not answer: launchctl print ${at.service} did not finish within 10s\nsupervisor: pid `,
        );
      }),
    90_000,
  );
});
