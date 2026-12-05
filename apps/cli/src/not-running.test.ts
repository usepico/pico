import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { brokenAnswer, daemonDouble, garbledDouble } from "../test/daemon-double.ts";
import {
  daemonFileOf,
  daemonOn,
  homeWith,
  ran,
  ranWithUnwritableStdout,
} from "../test/processes.ts";

const notRunning = /^pico-agent: the daemon is not running: .+\n$/u;

describe("pico-agent without a daemon that answers as it should", () => {
  it.live(
    "exits 69 with not running when there is no daemon.json, when daemon.json outlived its daemon, and when the daemon refuses the token",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith();
        const listed = ran(home.root, ["call", "plugins_list", "--home", home.home]);
        expect(yield* listed).toStrictEqual({
          code: 69,
          stdout: "",
          stderr: `pico-agent: the daemon is not running: there is no ${home.home}/state/daemon.json\n`,
        });

        const daemon = yield* daemonOn(home);
        const file = yield* Effect.promise(() => Bun.file(`${home.home}/state/daemon.json`).text());
        const { token } = yield* daemonFileOf(home.home);
        yield* Effect.promise(() =>
          Bun.write(`${home.home}/state/daemon.json`, file.replace(token, `${token.slice(1)}x`)),
        );
        const refused = yield* listed;
        expect(refused).toMatchObject({ code: 69, stdout: "" });
        expect(refused.stderr).toMatch(notRunning);
        expect(refused.stderr).not.toContain(token.slice(1));

        yield* Effect.promise(() => Bun.write(`${home.home}/state/daemon.json`, file));
        yield* daemon.signal("SIGKILL");
        yield* daemon.exited;
        const stale = yield* listed;
        expect(stale).toMatchObject({ code: 69, stdout: "" });
        expect(stale.stderr).toMatch(notRunning);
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
