import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import {
  daemonFileOf,
  daemonOn,
  homeWith,
  mediumStepsDaemon,
  ran,
  shortStepsDaemon,
  until,
} from "../test/processes.ts";
import { fakeLaunchd, runIn, statusOf, supervisorOn } from "../test/supervisor.ts";

const labelOf = (home: string) =>
  Effect.promise(async () => {
    await Bun.write(`${home}/user/.made`, "");
    const real = await Bun.$`realpath ${home}`.text();
    const digest = new Bun.CryptoHasher("sha256").update(real.trim()).digest("hex");
    return `dev.pico.agent.supervisor.${digest.slice(0, 12)}`;
  });

const writeToml = (home: { readonly home: string }, text: string) =>
  Effect.promise(() => Bun.write(`${home.home}/user/pico.toml`, text));

const quiet = ["--backoff-ms", "60000", "--backoff-max-ms", "60000"];

const supervisorAnswering = (
  home: { readonly home: string },
  fields: Readonly<Record<string, unknown>>,
) =>
  Effect.gen(function* () {
    const supervisor = yield* Effect.acquireRelease(
      Effect.sync(() =>
        Bun.serve({
          hostname: "127.0.0.1",
          port: 0,
          fetch: () =>
            Response.json({
              supervisorPid: 4242,
              home: home.home,
              daemonArgv: [],
              restarts: 0,
              lastExit: null,
              crashesInWindow: 0,
              crashLoop: false,
              lastFailure: null,
              readyTimeoutMs: 90_000,
              stopGraceMs: 10_000,
              ...fields,
            }),
        }),
      ),
      (server) => Effect.promise(() => server.stop(true)),
    );
    yield* Effect.promise(() =>
      Bun.write(
        `${home.home}/state/supervisor/control.json`,
        `{"port":${supervisor.port},"token":"t","pid":4242}`,
      ),
    );
  });

describe("pico-agent daemon status", () => {
  it.live(
    "shows the login item, the supervisor, and the daemon up with its pid, url and uptime",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith([]);
        const { env } = yield* fakeLaunchd(home.root);
        const supervisor = yield* supervisorOn(home, env);
        const file = yield* daemonFileOf(home.home);
        const status = yield* runIn(home, env).run("status");
        expect(status).toMatchObject({ code: 0, stderr: "" });
        const lines = status.stdout.split("\n");
        expect(lines.slice(0, 3)).toStrictEqual([
          `home: ${home.home}`,
          `login item: not loaded (${yield* labelOf(home.home)})`,
          `supervisor: pid ${supervisor.pid}`,
        ]);
        expect(lines[3]).toMatch(
          new RegExp(
            `^daemon: up, pid ${file.pid}, ws://127\\.0\\.0\\.1:${file.port}/rpc, up for \\d+(?:ms|s)$`,
            "u",
          ),
        );
        expect(lines.slice(4)).toStrictEqual(["launches: 1, recent failures: 0", ""]);

        const proxy = yield* Effect.acquireRelease(
          Effect.sync(() => {
            const seen = { connections: 0 };
            const server = Bun.listen({
              hostname: "127.0.0.1",
              port: 0,
              socket: { open: () => void (seen.connections += 1), data: () => {} },
            });
            return { server, seen };
          }),
          ({ server }) => Effect.sync(() => server.stop(true)),
        );
        const proxyUrl = `http://127.0.0.1:${proxy.server.port}`;
        const proxied = yield* runIn(home, {
          ...env,
          HTTP_PROXY: proxyUrl,
          http_proxy: proxyUrl,
          ALL_PROXY: proxyUrl,
          all_proxy: proxyUrl,
        }).run("status");
        expect(proxied).toMatchObject({ code: 0, stderr: "" });
        expect(proxied.stdout).toContain(`\nsupervisor: pid ${supervisor.pid}\n`);
        expect(proxy.seen.connections).toBe(0);
      }),
    60_000,
  );

  it.live(
    "prints a wait under a second in milliseconds with no space before the unit",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith([]);
        const { env } = yield* fakeLaunchd(home.root);
        yield* supervisorAnswering(home, {
          state: "backoff",
          nextLaunchInMs: 247,
          launch: 2,
          lastExit: "exited with code 1",
          crashesInWindow: 2,
        });
        const status = yield* runIn(home, env).run("status");
        expect(status).toMatchObject({ code: 0, stderr: "" });
        expect(status.stdout).toContain(
          "\ndaemon: backing off after a failure; the next launch is in 247ms\n",
        );
      }),
    60_000,
  );

  it.live(
    "shows a daemon backing off in a crash loop, with the stderr that names the daemon a dead supervisor left on the home; a restart after it is gone brings it up",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith([]);
        const { env } = yield* fakeLaunchd(home.root);
        const left = yield* daemonOn(home);
        yield* supervisorOn(home, env, {
          flags: ["--backoff-ms", "400", "--backoff-max-ms", "60000"],
          until: /^launches: 3, recent failures: 3, a crash loop$/mu,
        });
        const status = yield* statusOf(home, env);
        expect(status).toMatch(
          /\ndaemon: backing off after a failure; the next launch is in \d+(?:ms|s)\nlaunches: 3, recent failures: 3, a crash loop\nlast failure: launch 3: exited with code 1 before it was ready\n/u,
        );
        expect(status).toContain(
          `\n  pico-daemon: another daemon holds ${home.home}; the last daemon.json there names pid ${left.pid}\n`,
        );

        yield* left.signal("SIGTERM");
        expect(yield* left.exited).toBe(0);
        expect((yield* runIn(home, env).run("restart")).code).toBe(0);
        const after = yield* statusOf(home, env);
        expect(after).toMatch(/\ndaemon: up, pid \d+, ws:.*\nlaunches: 4, recent failures: 0\n$/u);
      }),
    60_000,
  );

  it.live(
    "shows the boot step the daemon is at while it starts, and a start timeout's reason names that step",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith(["sleepy"]);
        const { env } = yield* fakeLaunchd(home.root);
        const seen: Array<string> = [];
        const stuck =
          /\ndaemon: starting, pid \d+\nboot step: "setting up test\/sleepy"\nlaunches: 1, recent failures: 0\n$/u;
        yield* supervisorOn(home, env, {
          flags: ["--ready-timeout-ms", "5000", ...quiet],
          until: /^boot step: "setting up test\/sleepy"$/mu,
        });
        yield* until(
          Effect.map(statusOf(home, env), (status) => {
            seen.push(status);
            return /^daemon: backing off/mu.test(status);
          }),
          "the start timeout",
        );
        expect(seen.some((status) => stuck.test(status))).toBe(true);
        expect(seen.at(-1)).toContain(
          '\nlast failure: launch 1: start timed out after 5000 ms at boot step "setting up test/sleepy"; killed it\n',
        );
        expect(seen.at(-1)).not.toContain("boot step: ");
      }),
    60_000,
  );

  it.live(
    "comes up when a plugin's import and another's setup each hang past the ready timeout, and shows both off with their reasons",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith(["hang-import", "hang-setup"]);
        const { env } = yield* fakeLaunchd(home.root);
        yield* supervisorOn(home, env, {
          daemon: shortStepsDaemon,
          flags: ["--ready-timeout-ms", "2500", ...quiet],
        });
        expect(yield* statusOf(home, env)).toMatch(
          /\ndaemon: up, pid \d+, ws:.*\nlaunches: 1, recent failures: 0\n$/u,
        );
        const plugins = yield* ran(home.root, ["plugins", "status", "--home", home.home], env);
        expect(plugins.stdout).toContain(
          `(no id)          off  ${home.home}/user/plugins/hang-import\n  broken: its src/index.ts did not finish importing within 1s 500ms\n`,
        );
        expect(plugins.stdout).toContain(
          `test/hang-setup  off  ${home.home}/user/plugins/hang-setup\n  its setup took longer than 1500 ms\n`,
        );
      }),
    60_000,
  );

  it.live(
    "comes up when the last setup is slow and the plugin a conflict then turns off never finishes stopping, since the stop is a boot step of its own with its own limit",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith(["clinger", "slow"]);
        const { env } = yield* fakeLaunchd(home.root);
        yield* supervisorOn(home, env, {
          daemon: mediumStepsDaemon,
          flags: ["--ready-timeout-ms", "5250", ...quiet],
        });
        expect(yield* statusOf(home, env)).toMatch(
          /\ndaemon: up, pid \d+, ws:.*\nlaunches: 1, recent failures: 0\n$/u,
        );
        const log = yield* Effect.promise(() =>
          Bun.file(`${home.home}/state/supervisor/daemon.log`).text(),
        );
        expect(
          log.match(/^pico-daemon (?:booting (?:setting up test|stopping)|ready).*$/gmu),
        ).toMatchObject([
          "pico-daemon booting setting up test/clinger",
          "pico-daemon booting setting up test/slow",
          "pico-daemon booting stopping test/clinger",
          expect.stringMatching(/^pico-daemon ready /u),
        ]);
        const plugins = yield* ran(home.root, ["plugins", "status", "--home", home.home], env);
        expect(plugins.stdout).toContain(
          `test/clinger  off  ${home.home}/user/plugins/clinger\n  skipped: its action.call handlers and those of the builtin pico/daemon ask for an order that before: "*" or after: "*" contradicts\n`,
        );
        expect(plugins.stdout).toContain(`test/slow     on   ${home.home}/user/plugins/slow\n`);
      }),
    60_000,
  );

  it.live(
    "names the stop step in the start timeout's reason when a plugin a conflict turned off blocks the daemon while it stops",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith(["stalling"]);
        const { env } = yield* fakeLaunchd(home.root);
        yield* supervisorOn(home, env, {
          daemon: shortStepsDaemon,
          flags: ["--ready-timeout-ms", "2000", ...quiet],
          until: /^daemon: backing off/mu,
        });
        expect(yield* statusOf(home, env)).toContain(
          '\nlast failure: launch 1: start timed out after 2000 ms at boot step "stopping test/stalling"; killed it\n',
        );
      }),
    60_000,
  );

  it.live(
    "comes up when a plugin writes to stdout without a newline before its import hangs and the next import hangs too",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith(["chatty-hang-import", "hang-import"]);
        const { env } = yield* fakeLaunchd(home.root);
        yield* supervisorOn(home, env, {
          daemon: shortStepsDaemon,
          flags: ["--ready-timeout-ms", "2500", ...quiet],
        });
        expect(yield* statusOf(home, env)).toMatch(
          /\ndaemon: up, pid \d+, ws:.*\nlaunches: 1, recent failures: 0\n$/u,
        );
        const plugins = yield* ran(home.root, ["plugins", "status", "--home", home.home], env);
        for (const name of ["chatty-hang-import", "hang-import"])
          expect(plugins.stdout).toContain(
            `${home.home}/user/plugins/${name}\n  broken: its src/index.ts did not finish importing within 1s 500ms\n`,
          );
      }),
    60_000,
  );

  it.live(
    "shows a daemon stopped on exit 78, with the line of pico.toml it failed on",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith([]);
        const { env } = yield* fakeLaunchd(home.root);
        yield* writeToml(home, "[plugins\n");
        yield* supervisorOn(home, env, { flags: quiet, until: /^daemon: stopped/mu });
        const status = yield* runIn(home, env).run("status");
        expect(status).toMatchObject({ code: 0, stderr: "" });
        expect(status.stdout).toContain(
          [
            "daemon: stopped on a config error; fix it, then run pico-agent daemon restart",
            "launches: 1, recent failures: 0",
            "last failure: launch 1: exited with code 78 (EX_CONFIG); not relaunched until a restart",
          ].join("\n"),
        );
        expect(status.stdout).toContain(
          `\n  pico-daemon: ${home.home}/user/pico.toml at line 1, column 9: Expected ']'\n`,
        );
      }),
    60_000,
  );

  it.live(
    "exits 69 from status, restart and start while the supervisor stops, with the supervisor's own 503 message and no next step, and neither restart nor start touches launchd",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith([]);
        const launchd = yield* fakeLaunchd(home.root);
        const { env } = launchd;
        const supervisor = yield* supervisorOn(home, env, { flags: ["--stop-grace-ms", "20000"] });
        const { port } = yield* Effect.promise(
          () =>
            Bun.file(`${home.home}/state/supervisor/control.json`).json() as Promise<{
              readonly port: number;
            }>,
        );
        process.kill((yield* daemonFileOf(home.home)).pid, "SIGSTOP");
        yield* supervisor.signal("SIGTERM");
        const status = runIn(home, env).run("status");
        yield* until(
          Effect.map(status, ({ stderr }) => stderr.includes(" answered 503")),
          "status to find the supervisor stopping",
        );
        const stopping = `pico-agent: no supervisor answers on ${home.home}: the program on port ${port} answered 503: the supervisor is stopping\n`;
        expect(yield* status).toStrictEqual({
          code: 69,
          stdout: `home: ${home.home}\nlogin item: not loaded (${yield* labelOf(home.home)})\n`,
          stderr: stopping,
        });
        const before = yield* launchd.calls;
        expect(yield* runIn(home, env).run("restart")).toStrictEqual({
          code: 69,
          stdout: "",
          stderr: stopping,
        });
        expect(yield* launchd.calls).toBe(before);
        expect(yield* runIn(home, env).run("start")).toStrictEqual({
          code: 69,
          stdout: "",
          stderr: stopping,
        });
        expect(yield* launchd.changes).toStrictEqual([]);
      }),
    60_000,
  );

  it.live(
    "exits 69 from status and restart when no supervisor answers and the login item is loaded: no control.json, a refused port, or a port whose program never answers",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith([]);
        const launchd = yield* fakeLaunchd(home.root);
        const { env } = launchd;
        const daemon = runIn(home, env);
        const control = `${home.home}/state/supervisor/control.json`;
        const label = yield* labelOf(home.home);
        yield* launchd.loadedNotRunning(label);
        const found = `home: ${home.home}\nlogin item: loaded, not running (${label})\n`;
        const hint = "; start it with pico-agent daemon start\n";
        const absent = `pico-agent: no supervisor answers on ${home.home}: there is no ${control}${hint}`;
        expect(yield* daemon.run("status")).toStrictEqual({
          code: 69,
          stdout: found,
          stderr: absent,
        });
        expect(yield* daemon.run("restart")).toStrictEqual({
          code: 69,
          stdout: "",
          stderr: absent,
        });

        const closed = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data: () => {} } });
        const refusedPort = closed.port;
        closed.stop(true);
        yield* Effect.promise(() =>
          Bun.write(control, `{"port":${refusedPort},"token":"stale","pid":4242}`),
        );
        expect(yield* daemon.run("status")).toStrictEqual({
          code: 69,
          stdout: found,
          stderr: `pico-agent: no supervisor answers on ${home.home}: nothing answers on port ${refusedPort}${hint}`,
        });

        const target = { requests: 0 };
        const servers = yield* Effect.acquireRelease(
          Effect.sync(() => {
            const answering = Bun.serve({
              hostname: "127.0.0.1",
              port: 0,
              fetch: () => {
                target.requests += 1;
                return Response.json({});
              },
            });
            const redirecting = Bun.serve({
              hostname: "127.0.0.1",
              port: 0,
              fetch: () =>
                new Response(null, {
                  status: 307,
                  headers: { location: `http://127.0.0.1:${answering.port}/status` },
                }),
            });
            return { answering, redirecting };
          }),
          ({ answering, redirecting }) =>
            Effect.promise(() => Promise.all([answering.stop(true), redirecting.stop(true)])),
        );
        yield* Effect.promise(() =>
          Bun.write(control, `{"port":${servers.redirecting.port},"token":"stale","pid":4242}`),
        );
        expect(yield* daemon.run("status")).toStrictEqual({
          code: 69,
          stdout: found,
          stderr: `pico-agent: no supervisor answers on ${home.home}: the program on port ${servers.redirecting.port} answered 307${hint}`,
        });
        expect(target.requests).toBe(0);

        const silent = yield* Effect.acquireRelease(
          Effect.sync(() =>
            Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data: () => {} } }),
          ),
          (server) => Effect.sync(() => server.stop(true)),
        );
        yield* Effect.promise(() =>
          Bun.write(control, `{"port":${silent.port},"token":"stale","pid":4242}`),
        );
        const late = `pico-agent: no supervisor answers on ${home.home}: no answer within 3s${hint}`;
        expect(yield* daemon.run("status")).toStrictEqual({
          code: 69,
          stdout: found,
          stderr: late,
        });
        expect(yield* daemon.run("restart")).toStrictEqual({ code: 69, stdout: "", stderr: late });
      }),
    60_000,
  );
});
