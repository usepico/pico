import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { daemonFileOf, homeWith } from "../test/processes.ts";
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
        const up = `the daemon is up: pid ${file.pid}, ws://127.0.0.1:${file.port}/rpc\nevery plugin is on\n`;
        expect(started).toStrictEqual({
          code: 0,
          stdout: `loaded ${at.label} from ${at.plist}\n${up}`,
          stderr: "",
        });
        expect(yield* launchd.calls).toBe(
          `print ${at.service}\nbootstrap gui/${at.uid} ${at.plist}\n`,
        );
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
          `${at.label} already runs the supervisor, pid ${supervisor}\nthe running login item still uses its old plist: ${at.plist} changed; run pico-agent daemon stop, then pico-agent daemon start, to apply it\n${up}`,
        );

        expect(yield* daemon.run("stop")).toStrictEqual({
          code: 0,
          stdout: `stopped pico on ${home.home}: unloaded ${at.label}, and its supervisor, pid ${supervisor}, exited\n`,
          stderr: "",
        });
        expect([alive(supervisor), alive(file.pid)]).toStrictEqual([false, false]);
        expect(yield* Effect.promise(() => Bun.file(at.plist).exists())).toBe(false);
        expect(yield* launchd.calls).toBe(
          [
            `print ${at.service}`,
            `bootstrap gui/${at.uid} ${at.plist}`,
            ...Array.from({ length: 4 }, () => `print ${at.service}`),
            `bootout ${at.service}`,
            "",
          ].join("\n"),
        );
        expect(yield* daemon.run("stop")).toStrictEqual({
          code: 0,
          stdout: `nothing to stop: no login item was loaded for ${home.home}\n`,
          stderr: "",
        });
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
        const restarted = yield* daemon.run("start");
        expect(restarted).toMatchObject({ code: 0, stderr: "" });
        expect(restarted.stdout).toMatch(
          new RegExp(`^started ${at.label}\\nthe daemon is up: `, "u"),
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
          stderr: `pico-agent: launchd refused: launchctl bootstrap gui/${at.uid} ${at.plist} exited 5: Bootstrap failed: 5: Input/output error\n`,
        });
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
            "started the daemon the way start does: no supervisor answered and no login item was loaded",
            `loaded ${at.label} from ${at.plist}`,
            `the daemon is up: pid ${first.pid}, ws://127.0.0.1:${first.port}/rpc`,
            "every plugin is on",
            "",
          ].join("\n"),
          stderr: "",
        });
        expect(yield* Effect.promise(() => Bun.file(at.plist).exists())).toBe(true);
        expect(yield* launchd.calls).toBe(
          `print ${at.service}\nbootstrap gui/${at.uid} ${at.plist}\n`,
        );

        const restarted = yield* daemon.run("restart");
        const second = yield* daemonFileOf(home.home);
        expect(restarted).toStrictEqual({
          code: 0,
          stdout: `the daemon is up: pid ${second.pid}, ws://127.0.0.1:${second.port}/rpc\nevery plugin is on\n`,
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
            `pico-agent: the daemon was not restarted: ${home.home}/user/pico.toml does not parse:`,
            "  line 2, column 14: Invalid value 'tru'",
            "  2 | enabled = tru",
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
            "started the daemon the way start does: no supervisor answered and no login item was loaded",
            `loaded ${at.label} from ${at.plist}`,
            `the daemon is up: pid ${file.pid}, ws://127.0.0.1:${file.port}/rpc`,
            "every plugin is on",
            "",
          ].join("\n"),
          stderr: "",
        });
        expect(yield* launchd.calls).toBe(
          `print ${at.service}\nbootstrap gui/${at.uid} ${at.plist}\n`,
        );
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
