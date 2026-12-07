import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { type PluginName, writePlugins } from "../test/plugins.ts";
import { daemonFileOf, daemonOn, homeWith, shortStepsDaemon, until } from "../test/processes.ts";
import { daemonPid, fakeLaunchd, runIn, statusOf, supervisorOn } from "../test/supervisor.ts";
import { modelsOffAtBoot } from "../test/models-off.ts";

const writeToml = (home: { readonly home: string }, text: string) =>
  Effect.promise(() => Bun.write(`${home.home}/user/pico.toml`, text));

const addPlugins = (home: { readonly home: string }, names: ReadonlyArray<PluginName>) =>
  Effect.promise(() => writePlugins(home.home, names));

describe("pico-agent daemon restart", () => {
  it.live(
    "refuses a pico.toml that does not parse, naming its line and column, and leaves the daemon running",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith([]);
        const { env } = yield* fakeLaunchd(home.root);
        yield* supervisorOn(home, env);
        const before = yield* statusOf(home, env);
        yield* writeToml(home, '[plugins."acme/notes"]\nenabled = tru\n');
        expect(yield* runIn(home, env).run("restart")).toStrictEqual({
          code: 1,
          stdout: "",
          stderr: [
            `pico-agent: the daemon was not restarted: ${home.home}/user/pico.toml:2:14: Invalid value 'tru'`,
            "  2 | enabled = tru",
            "    |              ^",
            "",
          ].join("\n"),
        });
        const after = yield* statusOf(home, env);
        expect(daemonPid(after)).toBe(daemonPid(before));
        expect(after).toContain("\nlaunches: 1, recent failures: 0\n");
      }),
    60_000,
  );

  it.live(
    "refuses a pico.toml whose plugins key is not a table, as the daemon's boot would, and leaves the daemon running",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith([]);
        const { env } = yield* fakeLaunchd(home.root);
        yield* supervisorOn(home, env);
        const before = yield* statusOf(home, env);
        yield* writeToml(home, "plugins = 3\n");
        expect(yield* runIn(home, env).run("restart")).toStrictEqual({
          code: 1,
          stdout: "",
          stderr: `pico-agent: the daemon was not restarted: ${home.home}/user/pico.toml: plugins must be a table of one table per plugin, such as [plugins."pico/guard"], but it is 3\n`,
        });
        const after = yield* statusOf(home, env);
        expect(daemonPid(after)).toBe(daemonPid(before));
        expect(after).toContain("\nlaunches: 1, recent failures: 0\n");
        expect((yield* runIn(home, env).run("info")).code).toBe(0);
      }),
    60_000,
  );

  it.live(
    "puts the caret of a pico.toml refusal under its column when a tab and wide characters come before it",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith([]);
        const { env } = yield* fakeLaunchd(home.root);
        yield* writeToml(home, '[plugins."acme/notes"]\n\tgreeting = "日本語" tru\n');
        expect(yield* runIn(home, env).run("restart")).toStrictEqual({
          code: 1,
          stdout: "",
          stderr: [
            `pico-agent: the daemon was not restarted: ${home.home}/user/pico.toml:2:19: Expected the end of the line`,
            '  2 | \tgreeting = "日本語" tru',
            `    | \t${" ".repeat(20)}^`,
            "",
          ].join("\n"),
        });
      }),
    60_000,
  );

  it.live(
    "makes a damaged daemon.json readable again, as the hint of a command that read it says",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith([]);
        const { env } = yield* fakeLaunchd(home.root);
        yield* supervisorOn(home, env);
        const file = `${home.home}/state/daemon.json`;
        yield* Effect.promise(() => Bun.write(file, "{notes"));
        expect(yield* runIn(home, env).run("info")).toStrictEqual({
          code: 69,
          stdout: "",
          stderr: `pico-agent: cannot reach the daemon: ${file} is damaged (it is not JSON); restart it with pico-agent daemon restart\n`,
        });
        expect((yield* runIn(home, env).run("restart")).code).toBe(0);
        const info = yield* runIn(home, env).run("info");
        expect({ code: info.code, stderr: info.stderr }).toStrictEqual({ code: 0, stderr: "" });
      }),
    60_000,
  );

  it.live(
    "waits until the new daemon is up, then prints it and the plugins it could not turn on at boot, leaving out those turned off on purpose",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith();
        const { env } = yield* fakeLaunchd(home.root);
        yield* supervisorOn(home, env);
        const before = daemonPid(yield* statusOf(home, env));
        yield* addPlugins(home, [
          "idle",
          "failing",
          "config",
          "daemon",
          "thief",
          "ping",
          "pong",
          "model",
          "rival",
          "pusher",
        ]);
        yield* writeToml(home, '[plugins."test/smoke"]\nenabled = false\n');
        const restarted = yield* runIn(home, env).run("restart");
        const file = yield* daemonFileOf(home.home);
        const dir = (name: string) => `${home.home}/user/plugins/${name}`;
        expect(restarted).toStrictEqual({
          code: 0,
          stdout: [
            `the daemon is up: pid ${file.pid}, ws://127.0.0.1:${file.port}/rpc`,
            "off at boot:",
            ...modelsOffAtBoot,
            "  acme/config: skipped: the host's plugin pico/config is also named config",
            `  pico/daemon (${dir("daemon")}): skipped: the builtin pico/daemon has the same id`,
            "  test/failing: setup failed: the notes database is locked",
            `  acme/model: skipped: the plugin in ${dir("rival")} also registers the provider model`,
            "  acme/ping: skipped: it requires acme/pong, which requires it",
            "  acme/pong: skipped: it requires acme/ping, which requires it",
            '  acme/pusher: skipped: its action.call handlers and those of the builtin pico/daemon ask for an order that before: "*" or after: "*" contradicts',
            `  acme/rival: skipped: the plugin in ${dir("model")} also registers the provider model`,
            "  acme/thief: skipped: the builtin pico/daemon also defines the action daemon_status",
            "",
          ].join("\n"),
          stderr: "",
        });
        expect(file.pid).not.toBe(before);
        expect(yield* statusOf(home, env)).toContain("\nlaunches: 2, recent failures: 0\n");
      }),
    60_000,
  );

  it.live(
    "prints the up line alone when no plugin is off against the user's wish",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith([]);
        const { env } = yield* fakeLaunchd(home.root);
        yield* writeToml(home, '[plugins."pico/models"]\nenabled = false\n');
        yield* supervisorOn(home, env);
        const restarted = yield* runIn(home, env).run("restart");
        const file = yield* daemonFileOf(home.home);
        expect(restarted).toStrictEqual({
          code: 0,
          stdout: `the daemon is up: pid ${file.pid}, ws://127.0.0.1:${file.port}/rpc\n`,
          stderr: "",
        });
      }),
    60_000,
  );

  it.live(
    "waits as long as the new daemon keeps reporting boot steps, past the stop grace plus the ready timeout",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith([]);
        const { env } = yield* fakeLaunchd(home.root);
        yield* supervisorOn(home, env, {
          daemon: shortStepsDaemon,
          flags: ["--ready-timeout-ms", "2500", "--stop-grace-ms", "100"],
        });
        yield* addPlugins(home, [
          "hang-import",
          "hang-setup",
          "hang-setup-2",
          "hang-setup-3",
          "hang-setup-4",
          "hang-setup-5",
        ]);
        const asked = Date.now();
        const restarted = yield* runIn(home, env).run("restart");
        expect(Date.now() - asked).toBeGreaterThan(100 + 2500 + 5000);
        expect(restarted).toMatchObject({ code: 0, stderr: "" });
        expect(restarted.stdout).toMatch(/^the daemon is up: pid \d+, ws:/u);
        expect(restarted.stdout).toContain("\noff at boot:\n");
        expect(restarted.stdout).toContain(
          "  test/hang-setup-5: its setup took longer than 1500 ms\n",
        );
        expect(yield* statusOf(home, env)).toContain("\nlaunches: 2, recent failures: 0\n");
      }),
    60_000,
  );

  it.live(
    "follows a supervisor that replaced the one that took the restart under the same pid to its own launch",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith([]);
        const { env } = yield* fakeLaunchd(home.root);
        const daemon = yield* daemonOn(home);
        const url = /^pico-daemon ready (\S+)$/mu.exec(daemon.stdout())?.[1];
        const replacement = {
          supervisorPid: 4242,
          home: home.home,
          daemonArgv: [],
          state: "up",
          launch: 1,
          pid: daemon.pid,
          url,
          uptimeMs: 10,
          restarts: 0,
          lastExit: null,
          crashesInWindow: 0,
          crashLoop: false,
          lastFailure: null,
          readyTimeoutMs: 90_000,
          stopGraceMs: 10_000,
        };
        const controlFile = (token: string) =>
          Bun.write(
            `${home.home}/state/supervisor/control.json`,
            `{"port":${supervisor.port},"token":"${token}","pid":4242}`,
          );
        const supervisor = yield* Effect.acquireRelease(
          Effect.sync(() =>
            Bun.serve({
              hostname: "127.0.0.1",
              port: 0,
              fetch: async (request) => {
                if (request.method === "GET") return Response.json(replacement);
                await controlFile("replacement");
                return Response.json({ launch: 2 }, { status: 202 });
              },
            }),
          ),
          (server) => Effect.promise(() => server.stop(true)),
        );
        yield* Effect.promise(() => controlFile("taken"));
        const restart = yield* runIn(home, env).agent("restart");
        expect(yield* Effect.timeoutOption(restart.exited, "10 seconds")).toStrictEqual(
          Option.some(0),
        );
        expect(restart.stdout()).toBe(
          [
            `the daemon is up: pid ${daemon.pid}, ${url}`,
            "off at boot:",
            ...modelsOffAtBoot,
            "",
          ].join("\n"),
        );
      }),
    60_000,
  );

  it.live(
    "ends its wait for the new daemon on Ctrl-C with exit 130",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith([]);
        const { env } = yield* fakeLaunchd(home.root);
        yield* supervisorOn(home, env);
        yield* addPlugins(home, ["sleepy"]);
        const restart = yield* runIn(home, env).agent("restart");
        yield* until(
          Effect.map(statusOf(home, env), (status) =>
            status.includes('\nboot step: "setting up test/sleepy"\n'),
          ),
          "the new daemon to wait in its sleepy setup",
        );
        yield* restart.signal("SIGINT");
        expect(yield* Effect.timeoutOption(restart.exited, "3 seconds")).toStrictEqual(
          Option.some(130),
        );
        expect(restart.stderr()).toBe("");
      }),
    60_000,
  );

  it.live(
    "exits 1 with what status shows when the new daemon does not start",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith([]);
        const { env } = yield* fakeLaunchd(home.root);
        yield* supervisorOn(home, env);
        const blocked = `${home.home}/data/config`;
        yield* Effect.promise(async () => {
          await Bun.$`rm -r ${blocked}`.quiet();
          await Bun.write(blocked, "a file where pico/config keeps its data\n");
        });
        const failed = yield* runIn(home, env).run("restart");
        expect(failed).toMatchObject({ code: 1, stdout: "" });
        expect(failed.stderr).toContain(
          ["pico-agent: the daemon of launch 2 did not start:", "  supervisor: pid "].join("\n"),
        );
        expect(failed.stderr).toContain(
          "\n  daemon: backing off after a failure; the next launch is in ",
        );
        expect(failed.stderr).toContain(
          "\n  last failure: launch 2: exited with code 1 before it was ready\n",
        );
        expect(failed.stderr).toContain("\n    pico-daemon: pico/config is part of the host");
      }),
    60_000,
  );

  it.live(
    "ends both restarts when a second one supersedes the first",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith([]);
        const { env } = yield* fakeLaunchd(home.root);
        yield* supervisorOn(home, env);
        const daemon = runIn(home, env);
        const first = yield* daemon.agent("restart");
        const second = yield* daemon.agent("restart");
        expect([yield* first.exited, yield* second.exited]).toStrictEqual([0, 0]);
        const file = yield* daemonFileOf(home.home);
        const up = `the daemon is up: pid ${file.pid}, ws://127.0.0.1:${file.port}/rpc`;
        expect(second.stdout()).toBe([up, "off at boot:", ...modelsOffAtBoot, ""].join("\n"));
        expect(first.stdout()).toMatch(/^the daemon is up: pid \d+, ws:/u);
      }),
    60_000,
  );
});
