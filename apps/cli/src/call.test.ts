import { describe, expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import {
  agent,
  cliMain,
  daemonOn,
  homeWith,
  parsedJson,
  ran,
  ranWithDirectoryStdin,
  ranWithUnwritableStdout,
  spawned,
  type Stdin,
} from "../test/processes.ts";
import { daemonDouble } from "../test/daemon-double.ts";

const session = "01J0SMKTEST000000000000000";

const payloadBytes = (payload: object) => new TextEncoder().encode(JSON.stringify(payload)).length;

describe("pico-agent call", () => {
  it.live(
    "prints a Success output as 2-space JSON and exits 0, also for an action that is never offered to the model",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith();
        yield* daemonOn(home);
        const echoed = yield* ran(home.root, [
          "call",
          "smoke_echo",
          '{"value":{"notes":["first",{"done":false}],"count":2}}',
          "--home",
          home.home,
        ]);
        expect(echoed).toStrictEqual({
          code: 0,
          stdout: [
            "{",
            '  "notes": [',
            '    "first",',
            "    {",
            '      "done": false',
            "    }",
            "  ],",
            '  "count": 2',
            "}",
            "",
          ].join("\n"),
          stderr: "",
        });
        const listed = yield* ran(home.root, ["call", "plugins_list", "--home", home.home]);
        expect(listed.code).toBe(0);
        expect(parsedJson(listed.stdout)).toMatchObject({ restartPending: false, warnings: [] });
      }),
    60_000,
  );

  it.live(
    "prints a Failure as <code>: <message> on stderr and exits 1, and names the closest actions for a misspelled one",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith();
        yield* daemonOn(home);
        expect(
          yield* ran(home.root, [
            "call",
            "smoke_fail",
            '{"message":"the notes are locked"}',
            "--home",
            home.home,
          ]),
        ).toStrictEqual({ code: 1, stdout: "", stderr: "failed: the notes are locked\n" });
        expect(yield* ran(home.root, ["call", "plugns_list", "--home", home.home])).toStrictEqual({
          code: 1,
          stdout: "",
          stderr: "invalid: unknown action plugns_list; closest: plugins_list\n",
        });
      }),
    60_000,
  );

  it.live(
    "sends --session and --timeout in the payload, so the action runs for that session and stops at the timeout",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith();
        yield* daemonOn(home);
        const waited = (input: string, ...flags: ReadonlyArray<string>) =>
          ran(home.root, ["call", "smoke_wait", input, ...flags, "--home", home.home]);
        expect(yield* waited('{"millis":1}', "--session", session)).toStrictEqual({
          code: 0,
          stdout: `{\n  "session": "${session}"\n}\n`,
          stderr: "",
        });
        expect(yield* waited('{"millis":1}')).toStrictEqual({
          code: 1,
          stdout: "",
          stderr: "invalid: smoke_wait needs a session\n",
        });
        const started = yield* Clock.currentTimeMillis;
        const stopped = yield* waited('{"millis":30000}', "--session", session, "--timeout", "300");
        expect((yield* Clock.currentTimeMillis) - started).toBeLessThan(10_000);
        expect(stopped).toMatchObject({ code: 1, stdout: "" });
        expect(stopped.stderr).toMatch(/^timeout: smoke_wait ran longer than 300ms/u);
      }),
    60_000,
  );

  it.live(
    "reads the input as JSON from stdin when it is -, so a 1 MB input reaches the action whole, and never reads stdin without -, so an open stdin does not delay a call",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith();
        yield* daemonOn(home);
        const value = "naïve café ".repeat(100_000);
        const input = new TextEncoder().encode(`{ "value": "${value}" }\n`);
        expect(input.length).toBeGreaterThan(1_000_000);
        expect(
          yield* ran(home.root, ["call", "smoke_echo", "-", "--home", home.home], {}, input),
        ).toStrictEqual({ code: 0, stdout: `"${value}"\n`, stderr: "" });

        const idle = yield* agent(
          home.root,
          ["call", "plugins_list", "--home", home.home],
          {},
          "pipe",
        );
        expect(yield* Effect.timeout(idle.exited, "10 seconds")).toBe(0);
        expect(parsedJson(idle.stdout())).toMatchObject({ restartPending: false });
      }),
    60_000,
  );

  it.live(
    "exits 69 naming only the close code, not the daemon's close reason, when the daemon drops a request too large for it",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith([]);
        yield* daemonDouble(home.home, { maxRequestBytes: 4096 });
        expect(
          yield* ran(home.root, [
            "call",
            "smoke_echo",
            `{"value":"${"x".repeat(5000)}"}`,
            "--home",
            home.home,
          ]),
        ).toStrictEqual({
          code: 69,
          stdout: "",
          stderr:
            "pico-agent: lost the connection to the daemon (closed with code 1009); the call may or may not have taken effect\n",
        });
      }),
    60_000,
  );

  it.live(
    "reads at most 16 MiB of stdin and exits 2 before it reads daemon.json when stdin holds more or never ends, or when the request the input makes needs more than 16 MiB",
    () =>
      Effect.gen(function* () {
        const { root, home } = yield* homeWith([]);
        const stdinTooLarge = {
          code: 2,
          stdout: "",
          stderr:
            "pico-agent: stdin is too large: it holds more than 16777216 bytes (16 MiB), the most one request carries\n",
        };
        const spaces = new Uint8Array(16_777_217).fill(0x20);
        for (const command of [
          ["call", "smoke_echo"],
          ["subscribe", "smoke_ticks"],
        ])
          expect(yield* ran(root, [...command, "-", "--home", home], {}, spaces)).toStrictEqual(
            stdinTooLarge,
          );
        const endless = yield* spawned(
          [
            "bash",
            "-c",
            'yes | exec "$0" --no-install "$1" call smoke_echo - --home "$2"',
            process.execPath,
            cliMain,
            home,
          ],
          root,
        );
        expect(yield* endless.exited).toBe(2);
        expect(endless.stderr()).toBe(stdinTooLarge.stderr);
        expect((yield* ran(root, ["call", "--help"])).stdout).toContain(
          "the request with it must fit in 16777216 bytes (16 MiB)",
        );
        expect((yield* ran(root, ["--help"])).stdout).toContain(
          "input that is not JSON, or a request too large to send; nothing sent",
        );

        const numbers = Array.from({ length: 1_600_000 }, () => 1e9);
        const written = new TextEncoder().encode(`[${numbers.map(() => "1e9").join(",")}]`);
        expect(written.length).toBeLessThan(16_777_216);
        for (const [verb, action] of [
          ["call", "smoke_echo"],
          ["subscribe", "smoke_ticks"],
        ] as const) {
          const needs = payloadBytes({ action, input: numbers }) + 256;
          expect(yield* ran(root, [verb, action, "-", "--home", home], {}, written)).toStrictEqual({
            code: 2,
            stdout: "",
            stderr: `pico-agent: the request is too large: it needs ${needs} bytes, more than the 16777216 bytes (16 MiB) one request carries\n`,
          });
        }
      }),
    60_000,
  );

  it.live(
    "sends a request that needs exactly 16 MiB, its input's UTF-8 bytes as compact JSON plus 256, and the daemon answers it; a byte more exits 2",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith();
        yield* daemonOn(home);
        const around = payloadBytes({ action: "smoke_echo", input: { value: "" } }) + 256;
        const free = 16_777_216 - around;
        const value = `${"é".repeat(Math.floor(free / 2))}${"x".repeat(free % 2)}`;
        const input = (text: string) => new TextEncoder().encode(`{ "value": "${text}" }`);
        const fits = yield* ran(
          home.root,
          ["call", "smoke_echo", "-", "--home", home.home],
          {},
          input(value),
        );
        expect({ code: fits.code, stderr: fits.stderr }).toStrictEqual({ code: 0, stderr: "" });
        expect(fits.stdout === `"${value}"\n`).toBe(true);
        expect(
          yield* ran(
            home.root,
            ["call", "smoke_echo", "-", "--home", home.home],
            {},
            input(`${value}x`),
          ),
        ).toStrictEqual({
          code: 2,
          stdout: "",
          stderr:
            "pico-agent: the request is too large: it needs 16777217 bytes, more than the 16777216 bytes (16 MiB) one request carries\n",
        });
      }),
    60_000,
  );

  it.live(
    "exits 2 on a usage error before it reads daemon.json: an unknown flag or command, a missing argument, input that is not JSON, a bad --session or --timeout, and with - a stdin that is empty, not UTF-8, not JSON or a directory",
    () =>
      Effect.gen(function* () {
        const { root, home } = yield* homeWith([]);
        const usage = (args: ReadonlyArray<string>, stdin: Stdin) =>
          ran(root, [...args, "--home", home], {}, stdin);
        const text = (value: string) => new TextEncoder().encode(value);
        const cases: ReadonlyArray<readonly [ReadonlyArray<string>, string, Stdin?]> = [
          [["call", "plugins_list", "--sesion", session], "Unrecognized flag: --sesion"],
          [["call", "plugins_list", "{notes"], "the input is not JSON"],
          [["call", "plugins_list", "--session", "notes"], "Invalid value for flag --session"],
          [["call", "plugins_list", "--timeout", "0"], "Invalid value for flag --timeout"],
          [["call", "plugins_list", "--timeout", "1.5"], "Invalid value for flag --timeout"],
          [["subscribe", "plugins_watch", "[1,"], "the input is not JSON"],
          [["cal", "plugins_list"], 'Unknown subcommand "cal"'],
          [["call"], "Missing required argument: action"],
          [["plugins", "enable"], "Missing required argument: plugin"],
          [["--version"], "Unrecognized flag: --version"],
          [["--completions", "bash"], "Unrecognized flag: --completions"],
          [
            ["call", "plugins_list", "-"],
            "pico-agent: stdin is empty; - reads the input as JSON from stdin\n",
          ],
          [
            ["call", "plugins_list", "-"],
            "pico-agent: stdin is empty; - reads the input as JSON from stdin\n",
            text(" \n\t"),
          ],
          [
            ["call", "plugins_list", "-"],
            "pico-agent: stdin is not JSON: Expected a valid JSON string\n",
            text("{notes"),
          ],
          [
            ["call", "plugins_list", "-"],
            "pico-agent: stdin is not UTF-8\n",
            Uint8Array.of(0x22, 0xff, 0x22),
          ],
          [["subscribe", "plugins_watch", "-"], "pico-agent: stdin is not JSON", text("[1,")],
          [["call", "plugins_list", "-", "{}"], 'Unexpected positional argument: "{}"', text("{}")],
          [["plugins", "status", "-"], 'Unexpected positional argument: "-"', text("{}")],
        ];
        for (const [args, message, stdin = "ignore"] of cases) {
          const answer = yield* usage(args, stdin);
          expect({ args, code: answer.code, stdout: answer.stdout }).toStrictEqual({
            args,
            code: 2,
            stdout: "",
          });
          expect(answer.stderr).toContain(message);
          expect(answer.stderr).not.toContain("not running");
        }
        const directory = yield* ranWithDirectoryStdin(root, [
          "call",
          "plugins_list",
          "-",
          "--home",
          home,
        ]);
        expect(directory.code).toBe(2);
        expect(directory.stderr).toMatch(/^pico-agent: cannot read stdin: EISDIR[^\n]*\n$/u);
      }),
    60_000,
  );

  it.live(
    "exits 70 with the fault, not 2, when reading stdin fails without an error the system reports",
    () =>
      Effect.gen(function* () {
        const { root, home } = yield* homeWith([]);
        const cli = yield* spawned(
          [
            process.execPath,
            "--no-install",
            "--preload",
            `${import.meta.dirname}/../test/stdin-defect.ts`,
            cliMain,
            "call",
            "plugins_list",
            "-",
            "--home",
            home,
          ],
          root,
          {},
          new TextEncoder().encode("{}"),
        );
        expect(yield* cli.exited).toBe(70);
        expect(cli.stderr()).toMatch(
          /^pico-agent: Error: an invented fault while reading stdin\n/u,
        );
      }),
  );

  it.live("lists each exit code in its help", () =>
    Effect.gen(function* () {
      const { root } = yield* homeWith([]);
      const help = yield* ran(root, ["--help"]);
      expect(help.code).toBe(0);
      const section = help.stdout.slice(help.stdout.indexOf("EXIT CODES"));
      expect(section.split("\n").map((line) => line.trim().split(/\s+/u)[0])).toStrictEqual([
        "EXIT",
        "0",
        "1",
        "2",
        "69",
        "70",
        "130",
        "141",
        "",
      ]);
    }),
  );

  it.live(
    "exits 70 and names the error when stdout fails other than by closing, and 141 without a word when its help meets a closed stdout",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith();
        yield* daemonOn(home);
        const failed = {
          code: 70,
          stderr: "pico-agent: cannot write to stdout: EBADF: bad file descriptor, write\n",
        };
        expect(
          yield* ranWithUnwritableStdout(home.root, [
            "call",
            "smoke_echo",
            '{"value":1}',
            "--home",
            home.home,
          ]),
        ).toStrictEqual(failed);
        expect(yield* ranWithUnwritableStdout(home.root, ["--help"])).toStrictEqual(failed);

        const closed = yield* spawned(
          [
            "bash",
            "-c",
            `{ sleep 1; exec "$0" --no-install "$1" --help; } | true; exit "\${PIPESTATUS[0]}"`,
            process.execPath,
            cliMain,
          ],
          home.root,
        );
        expect(yield* closed.exited).toBe(141);
        expect(closed.stderr()).toBe("");
      }),
    60_000,
  );
});
