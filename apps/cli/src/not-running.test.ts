import { describe, expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import { brokenAnswer, daemonDouble, garbledDouble, proxyDouble } from "../test/daemon-double.ts";
import {
  daemonFileOf,
  daemonOn,
  homeWith,
  ran,
  ranWithUnwritableStdout,
} from "../test/processes.ts";

const notRunning = (stderr: string) => ({
  code: 69,
  stdout: "",
  stderr: `pico-agent: ${stderr}\n`,
});

const fields = {
  pid: 4242,
  port: 50123,
  token: "Ol9sdx3RmZ0bXAG9-l9sdx3RmZ0bXAG9_l9sdx3RmZ0",
  protocolVersion: 2,
};

const damagedFiles: ReadonlyArray<readonly [string, string]> = [
  ["", "it is empty"],
  ["{notes", "it is not JSON"],
  [JSON.stringify({ ...fields, port: undefined }), "port: missing key"],
  [JSON.stringify({ ...fields, port: 0 }), "port: expected a value between 1 and 65535"],
  [JSON.stringify({ ...fields, port: 70_000 }), "port: expected a value between 1 and 65535"],
  [JSON.stringify({ ...fields, pid: -1 }), "pid: expected a value greater than 0"],
  [
    JSON.stringify({ ...fields, token: "x" }),
    "token: expected the 43 base64url characters of a token",
  ],
];

describe("pico-agent without a daemon that answers as it should", () => {
  it.live(
    "exits 69 and says why when there is no daemon.json, when the daemon refuses the token, when nothing listens on daemon.json's port, and when another home's daemon holds it; daemon info says the same",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith();
        const listed = ran(home.root, ["call", "plugins_list", "--home", home.home]);
        const info = ran(home.root, ["daemon", "info", "--home", home.home]);
        const missing = notRunning(
          `the daemon is not running: ${home.home}/state/daemon.json does not exist; start it with pico-agent daemon start`,
        );
        expect(yield* listed).toStrictEqual(missing);
        expect(yield* info).toStrictEqual(missing);

        const daemon = yield* daemonOn(home);
        const file = yield* Effect.promise(() => Bun.file(`${home.home}/state/daemon.json`).text());
        const { port, token } = yield* daemonFileOf(home.home);
        const refusedBy = (port: number) =>
          notRunning(
            `the daemon is not running: the process on port ${port} refused this home's token (another process now holds the port); start it with pico-agent daemon start`,
          );
        yield* Effect.promise(() =>
          Bun.write(`${home.home}/state/daemon.json`, file.replace(token, `${token.slice(1)}x`)),
        );
        expect(yield* listed).toStrictEqual(refusedBy(port));
        expect(yield* info).toStrictEqual(refusedBy(port));

        yield* Effect.promise(() => Bun.write(`${home.home}/state/daemon.json`, file));
        yield* daemon.signal("SIGKILL");
        yield* daemon.exited;
        const free = notRunning(
          `the daemon is not running: nothing listens on port ${port} (its daemon.json is left from a daemon that died); start it with pico-agent daemon start`,
        );
        expect(yield* listed).toStrictEqual(free);
        expect(yield* info).toStrictEqual(free);

        const other = { root: home.root, home: `${home.root}/other` };
        yield* daemonOn(other);
        const held = (yield* daemonFileOf(other.home)).port;
        yield* Effect.promise(() =>
          Bun.write(
            `${home.home}/state/daemon.json`,
            file.replace(`"port":${port}`, `"port":${held}`),
          ),
        );
        expect(yield* listed).toStrictEqual(refusedBy(held));
      }),
    60_000,
  );

  it.live(
    "exits 69 with one line that names daemon.json and what is wrong with it when the file is damaged or cannot be read, instead of failing later to connect, and says to restart only for a damaged file",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith([]);
        const file = `${home.home}/state/daemon.json`;
        const damaged = (problem: string) =>
          notRunning(
            `cannot reach the daemon: ${file} is damaged (${problem}); restart it with pico-agent daemon restart`,
          );
        for (const [text, problem] of damagedFiles) {
          yield* Effect.promise(() => Bun.write(file, text));
          for (const command of [
            ["call", "plugins_list"],
            ["daemon", "info"],
          ])
            expect({
              text,
              ...(yield* ran(home.root, [...command, "--home", home.home])),
            }).toStrictEqual({ text, ...damaged(problem) });
        }
        const unreadable = (code: string) =>
          notRunning(`cannot reach the daemon: reading ${file} failed with ${code}`);
        yield* Effect.promise(() => Bun.$`chmod 000 ${file}`.quiet());
        expect(yield* ran(home.root, ["call", "plugins_list", "--home", home.home])).toStrictEqual(
          unreadable("EACCES"),
        );
        yield* Effect.promise(() => Bun.$`rm ${file} && mkdir ${file}`.quiet());
        expect(yield* ran(home.root, ["daemon", "info", "--home", home.home])).toStrictEqual(
          unreadable("EISDIR"),
        );
      }),
    60_000,
  );

  it.live(
    "goes straight to daemon.json's port, never through the proxy that HTTP_PROXY, http_proxy, ALL_PROXY or all_proxy names",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith([]);
        const port = yield* Effect.scoped(
          Effect.map(daemonDouble(home.home), (daemon) => daemon.port),
        );
        const proxy = yield* proxyDouble;
        expect(
          yield* ran(home.root, ["call", "plugins_list", "--home", home.home], {
            HTTP_PROXY: proxy.url,
            http_proxy: proxy.url,
            ALL_PROXY: proxy.url,
            all_proxy: proxy.url,
            NO_PROXY: "",
            no_proxy: "",
          }),
        ).toStrictEqual(
          notRunning(
            `the daemon is not running: nothing listens on port ${port} (its daemon.json is left from a daemon that died); start it with pico-agent daemon start`,
          ),
        );
        expect(yield* proxy.connections).toBe(0);
      }),
  );

  it.live(
    "exits 69 within 15 s saying the daemon may be frozen, with its pid, when the port takes the connection and never answers",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith([]);
        const daemon = yield* daemonOn(home);
        const { port } = yield* daemonFileOf(home.home);
        yield* daemon.signal("SIGSTOP");
        const since = yield* Clock.currentTimeMillis;
        expect(yield* ran(home.root, ["call", "plugins_list", "--home", home.home])).toStrictEqual(
          notRunning(
            `the daemon (pid ${daemon.pid}) did not answer within 10s: port ${port} took the connection but sent nothing; it may be frozen; restart it with pico-agent daemon restart`,
          ),
        );
        expect((yield* Clock.currentTimeMillis) - since).toBeLessThan(15_000);
      }),
    60_000,
  );

  it.live(
    "reads daemon.json again on every call, so a daemon restart between two calls needs nothing from it",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith();
        const listed = ran(home.root, ["call", "smoke_echo", '{"value":1}', "--home", home.home]);
        const first = yield* daemonOn(home);
        expect(yield* listed).toStrictEqual({ code: 0, stdout: "1\n", stderr: "" });
        yield* first.signal("SIGTERM");
        expect(yield* first.exited).toBe(0);
        yield* daemonOn(home);
        expect(yield* listed).toStrictEqual({ code: 0, stdout: "1\n", stderr: "" });
      }),
    60_000,
  );

  it.live(
    "exits 69 naming both protocol versions when the daemon speaks another, while daemon info prints that daemon and exits 0",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith([]);
        const file = yield* daemonDouble(home.home, { version: 3 });
        const mismatch =
          "pico-agent: the daemon speaks protocol version 3, and this pico-agent speaks version 2\n";
        expect(yield* ran(home.root, ["call", "plugins_list", "--home", home.home])).toStrictEqual({
          code: 69,
          stdout: "",
          stderr: mismatch,
        });
        expect(
          yield* ran(home.root, ["subscribe", "plugins_watch", "--home", home.home]),
        ).toStrictEqual({ code: 69, stdout: "", stderr: mismatch });
        expect(yield* ran(home.root, ["daemon", "info", "--home", home.home])).toStrictEqual({
          code: 0,
          stdout: [
            `home: ${home.home}`,
            "pid: 4242",
            `url: ws://127.0.0.1:${file.port}/rpc`,
            "protocol version: 3",
            "",
          ].join("\n"),
          stderr: mismatch,
        });
        expect(
          yield* ranWithUnwritableStdout(home.root, [
            "daemon",
            "info",
            "--json",
            "--home",
            home.home,
          ]),
        ).toStrictEqual({
          code: 70,
          stderr: "pico-agent: cannot write to stdout: EBADF: bad file descriptor, write\n",
        });
      }),
    60_000,
  );

  it.live("exits 70 and prints the defect when the daemon's answer is one", () =>
    Effect.gen(function* () {
      const home = yield* homeWith([]);
      yield* daemonDouble(home.home, { answer: brokenAnswer });
      const broken = yield* ran(home.root, ["call", "plugins_list", "--home", home.home]);
      expect(broken).toMatchObject({ code: 70, stdout: "" });
      expect(broken.stderr).toMatch(/^pico-agent: .*the daemon double broke/u);
    }),
  );

  it.live(
    "exits 70, not 69 with not running, when the daemon's answer to Initialize does not decode",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith([]);
        yield* garbledDouble(home.home);
        const garbled = yield* ran(home.root, ["call", "plugins_list", "--home", home.home]);
        expect(garbled).toMatchObject({ code: 70, stdout: "" });
        expect(garbled.stderr).toMatch(/^pico-agent: /u);
        expect(garbled.stderr).not.toContain("not running");
      }),
  );
});
