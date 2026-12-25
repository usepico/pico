import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { connect, readEndpoint } from "@usepico/server/client";
import {
  clientOf,
  created,
  createdOutcome,
  entries,
  endpointOf,
  exists,
  fileText,
  finished,
  modeOf,
  notRunning,
  removed,
  serverDir,
  serverFile,
  spawned,
  tempDir,
  writeFile,
} from "../test/runtime-process.ts";
import { report, withFirstParty } from "../test/first-party.ts";
import { authFile, CODEX_CLIENT_VERSION } from "@usepico/pi/testing";

// The daemon on a home with this checkout's plugins installed, unless the home has plugins already.
const started = (root: string, home: string) =>
  Effect.gen(function* () {
    if (!(yield* exists(`${home}/plugins`))) yield* withFirstParty(home);
    const daemon = yield* spawned({ args: ["--home", home, "daemon"], root });
    yield* daemon.ready;
    return daemon;
  });

const recordOutgoing = new URL("../test/record-outgoing.ts", import.meta.url).pathname;
const answerCodex = new URL("../test/answer-codex.ts", import.meta.url).pathname;

const preloading = (...files: ReadonlyArray<string>) => [
  process.execPath,
  ...files.flatMap((file) => ["--preload", file]),
  `${import.meta.dirname}/main.ts`,
];

const outgoingOf = (stderr: string) => [...new Set(stderr.match(/^outgoing .*$/gmu))];

const failed = (root: string, args: ReadonlyArray<string>) => finished({ args, root });

const relayUrl = 'url = "ws://127.0.0.1:9"\n';

const listed = { _tag: "Success", output: [] };

describe("pico-runtime daemon", () => {
  it.live(
    "boots an empty home with pico/daemon alone: prints its report and the ready line, writes no daemon.json and no plugins.json, and a client finds no pico/server",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/home`;
        const daemon = yield* spawned({ args: ["--home", home, "daemon"], root });
        yield* daemon.ready;
        expect(daemon.stdout().split("\n")).toEqual([
          expect.stringMatching(/^@usepico\/daemon +pico\/daemon +on$/u),
          "pico-daemon ready",
          "",
        ]);
        expect(yield* exists(`${home}/state/daemon.json`)).toBe(false);
        expect(yield* exists(`${home}/state/plugins.json`)).toBe(false);
        expect((yield* notRunning(home)).reason).toStrictEqual({
          _tag: "NoServerFile",
          file: serverFile(home),
        });
      }),
    60_000,
  );

  it.live(
    "boots a home with this checkout's plugins installed: reports each on but pico/relay, which is off by default, a client finds pico/server through the home's data dir, and creating a session loads pi-natives from pico/pi's own version directory, writing no addon into the home and nothing under ~/.omp",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/home`;
        const daemon = yield* started(root, home);
        expect(daemon.stdout().split("\n")).toEqual(report());
        expect(daemon.stderr()).toContain("pico/transcript set up in");
        const client = yield* clientOf(home);
        expect(yield* client.call("pico/transcript/list", {})).toStrictEqual(listed);
        expect(yield* exists(`${home}/state/daemon.json`)).toBe(false);
        expect(yield* created(home, "01KDVDNA006WS0A7AS7VS1T4TR", root)).toStrictEqual(
          createdOutcome,
        );
        expect(yield* exists(`${root}/.omp`)).toBe(false);
        expect(yield* exists(`${home}/cache`)).toBe(false);
        expect(
          (yield* entries(`${home}/data`, { recursive: true })).filter((path) =>
            path.endsWith(".node"),
          ),
        ).toEqual([]);
      }),
    60_000,
  );

  it.live.each([
    ["connects to nothing when pico.toml has no table for pico/relay", "", []],
    [
      "connects to nothing when pico/relay has a url and enabled = false",
      `[plugins."@usepico/relay"]\nenabled = false\n${relayUrl}`,
      [],
    ],
    [
      "connects to the relay and nowhere else when pico/relay has a url and enabled = true",
      `[plugins."@usepico/relay"]\nenabled = true\n${relayUrl}`,
      [expect.stringMatching(/^outgoing websocket ws:\/\/127\.0\.0\.1:9\/ws\?/u)],
    ],
  ] as const)(
    "%s",
    ([_title, toml, outgoing]) =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/home`;
        yield* withFirstParty(home);
        yield* writeFile(`${home}/user/pico.toml`, toml);
        const args = ["--home", home, "daemon"];
        const runtime = preloading(recordOutgoing);
        const daemon = yield* spawned({ args, root, runtime });
        yield* daemon.ready;
        yield* Effect.sleep("400 millis");
        expect(outgoingOf(daemon.stderr())).toEqual(outgoing);
      }),
    60_000,
  );

  it.live.each([
    [
      "connects to nothing but the model endpoint when it sends a Codex request, which carries the version pi-catalog ships with",
      {},
      CODEX_CLIENT_VERSION,
    ],
    [
      "connects to nothing but the model endpoint when it sends a Codex request, which carries the user's PI_AI_CODEX_CLIENT_VERSION",
      { PI_AI_CODEX_CLIENT_VERSION: "9.9.9" },
      "9.9.9",
    ],
  ] as const)(
    "%s",
    ([_title, env, version]) =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/home`;
        yield* withFirstParty(home);
        const auth = yield* authFile(`${root}/auth/agent.db`, "key-1", "openai-codex");
        const toml = `[plugins."@usepico/pi"]\nauthFile = "${auth}"\n`;
        yield* writeFile(`${home}/user/pico.toml`, toml);
        const daemon = yield* spawned({
          args: ["--home", home, "daemon"],
          root,
          runtime: preloading(answerCodex, recordOutgoing),
          env: { NODE_ENV: "production", ...env },
        });
        yield* daemon.ready;
        const client = yield* clientOf(home);
        const answer = yield* client.call("pico/models/reply", {
          model: { provider: "openai-codex", model: "gpt-5.6-luna" },
          messages: [{ role: "user", parts: [{ type: "text", text: "Hi." }] }],
        });
        expect(answer).toMatchObject({ _tag: "Success", output: { _tag: "Reply" } });
        yield* daemon.signal("SIGTERM");
        expect(yield* daemon.exited).toBe(0);
        expect(outgoingOf(daemon.stderr())).toEqual([
          "outgoing fetch https://chatgpt.com/backend-api/codex/responses",
        ]);
        expect(daemon.stderr().match(/^codex version .*$/gmu)).toEqual([
          `codex version ${version}`,
        ]);
      }),
    60_000,
  );

  it.live(
    "hands its plugins the HOME it started with as the homedir, so pico/files reads ~/ under HOME, and creates no user dir in the home",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/home`;
        yield* writeFile(`${root}/notes.txt`, "under HOME\n");
        yield* started(root, home);
        const client = yield* clientOf(home);
        expect(yield* client.call("pico/files/read", { path: "~/notes.txt" })).toMatchObject({
          _tag: "Success",
          output: { path: `${root}/notes.txt` },
        });
        expect(yield* exists(`${home}/user`)).toBe(false);
      }),
    60_000,
  );

  it.live(
    "exits 75 on a home another daemon holds, naming the home, and leaves that daemon serving",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/home`;
        yield* started(root, home);
        yield* endpointOf(home);
        const before = yield* fileText(serverFile(home));

        const second = yield* failed(root, ["--home", home, "daemon"]);
        expect(second).toEqual({
          code: 75,
          stdout: "",
          stderr: `pico-daemon: another daemon holds ${home}\n`,
        });
        expect(yield* fileText(serverFile(home))).toBe(before);
        const client = yield* clientOf(home);
        expect(yield* client.call("pico/transcript/list", {})).toStrictEqual(listed);
      }),
    60_000,
  );

  it.live.each(["SIGTERM", "SIGINT"] as const)(
    "shuts down on %s: exits 0, removes server.json, stops listening and frees the home for the next daemon",
    (signal) =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/home`;
        const first = yield* started(root, home);
        const endpoint = yield* endpointOf(home);
        yield* first.signal(signal);
        expect(yield* first.exited).toBe(0);
        expect(first.stderr()).not.toContain("pico-daemon:");
        expect((yield* notRunning(home)).reason).toStrictEqual({
          _tag: "NoServerFile",
          file: serverFile(home),
        });
        expect((yield* Effect.flip(connect(endpoint))).reason).toStrictEqual({
          _tag: "NothingListens",
          port: endpoint.port,
        });

        yield* started(root, home);
        const client = yield* clientOf(home);
        expect(yield* client.call("pico/transcript/list", {})).toStrictEqual(listed);
      }),
    60_000,
  );

  it.live(
    "takes the home of a daemon killed with SIGKILL, whose server.json a client finds stale, and replaces that server.json",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/home`;
        const killed = yield* started(root, home);
        const stale = yield* endpointOf(home);
        yield* killed.signal("SIGKILL");
        yield* killed.exited;
        expect((yield* notRunning(home)).reason).toStrictEqual({
          _tag: "NothingListens",
          port: stale.port,
        });

        yield* started(root, home);
        expect(yield* endpointOf(home)).toStrictEqual(stale);
        const client = yield* clientOf(home);
        expect(yield* client.call("pico/transcript/list", {})).toStrictEqual(listed);
      }),
    60_000,
  );

  it.live(
    "exits with one line on stderr and writes no server.json: 78 naming pico.toml when it does not parse, keeping a reason that spans lines on its line, 78 naming state/plugins.json when it cannot be read, 78 naming HOME when HOME is not set, rather than taking the homedir from the user database, 1 when the daemon module fails to load, and 1 with the reason when the home cannot be made",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const at = (name: string) => `${root}/${name}`;
        yield* writeFile(`${at("toml")}/user/pico.toml`, "[plugins\n");
        yield* writeFile(`${at("lines")}/user/pico.toml`, '[plugins]\n"line\\nbreak" = 1\n');
        yield* writeFile(`${at("plugins")}/state/plugins.json/inside`, "");
        yield* writeFile(at("file"), "a file, not a home\n");
        const main = `${import.meta.dirname}/main.ts`;
        const failures = [
          ["toml", 78, `${RegExp.escape(`${at("toml")}/user/pico.toml`)}: .+`],
          ["lines", 78, `.*"line\\\\nbreak".*`],
          ["plugins", 78, `${RegExp.escape(`${at("plugins")}/state/plugins.json`)}: .+`],
          ["no-env", 78, "HOME is not set", ["/usr/bin/env", "-u", "HOME", process.execPath, main]],
          [
            "no-module",
            1,
            "the daemon module failed to load",
            [
              process.execPath,
              "--preload",
              `${import.meta.dirname}/../test/daemon-fails-to-load.ts`,
              main,
            ],
          ],
          ["file", 1, `.*${RegExp.escape(at("file"))}.*`],
        ] as const;
        const runs = yield* Effect.forEach(failures, ([name, , , runtime]) =>
          Effect.gen(function* () {
            const args = ["--home", at(name), "daemon"];
            const run = yield* finished(
              runtime === undefined ? { args, root } : { args, root, runtime },
            );
            const server = name === "file" ? false : yield* exists(serverFile(at(name)));
            return { ...run, server };
          }),
        );
        expect(runs).toEqual(
          failures.map(([, code, reason]) => ({
            code,
            stdout: "",
            stderr: expect.stringMatching(new RegExp(`^pico-daemon: ${reason}\\n$`, "u")),
            server: false,
          })),
        );
      }),
    60_000,
  );

  it.live(
    "runs with a plugin its settings turn off, and the report says why, while pico/profiles stays on with an invalid profile and an unknown key and logs why",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/home`;
        yield* writeFile(
          `${home}/user/pico.toml`,
          [
            '[plugins."@usepico/pi"]',
            "authFile = 3",
            '[plugins."@usepico/profiles".profiles."team/worker"]',
            'deny = ["pico/shell/*"]',
            '[plugins."@usepico/profiles".profile.worker]',
            'deny = ["pico/shell/*"]',
            "",
          ].join("\n"),
        );
        const daemon = yield* started(root, home);
        expect(daemon.stdout().split("\n")).toEqual(
          report({ pi: ["pico/pi", "off  bad settings: authFile: Expected string"] }),
        );
        for (const reason of [
          "profiles.team/worker: Expected a profile name that is not empty and has no /",
          "profile: Expected no excess property",
        ])
          expect(daemon.stderr().split(reason)).toHaveLength(2);
        const client = yield* clientOf(home);
        expect(yield* client.call("pico/transcript/list", {})).toStrictEqual(listed);
      }),
    60_000,
  );

  it.live(
    "runs with pico/server disabled in pico.toml, says so in the report, makes no pico/server data dir and a client finds it not running",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/home`;
        yield* writeFile(
          `${home}/user/pico.toml`,
          '[plugins."@usepico/server"]\nenabled = false\n',
        );
        const daemon = yield* started(root, home);
        expect(daemon.stdout().split("\n")).toEqual(
          report({ server: ["-", "off  disabled in pico.toml"] }),
        );
        expect(yield* exists(serverDir(home))).toBe(false);
        expect((yield* notRunning(home)).reason).toStrictEqual({
          _tag: "NoServerFile",
          file: serverFile(home),
        });
      }),
    60_000,
  );

  it.live(
    "leaves the server.json of a daemon killed with SIGKILL when the next one runs with pico/server disabled, and a client reading it finds pico/server not running",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/home`;
        const killed = yield* started(root, home);
        const stale = yield* endpointOf(home);
        yield* killed.signal("SIGKILL");
        yield* killed.exited;
        yield* writeFile(
          `${home}/user/pico.toml`,
          '[plugins."@usepico/server"]\nenabled = false\n',
        );
        const daemon = yield* started(root, home);
        expect(daemon.stdout()).toMatch(/^@usepico\/server +- +off +disabled in pico\.toml$/mu);
        expect(yield* readEndpoint(serverDir(home))).toStrictEqual(stale);
        // Another process may have taken the port since the kill.
        expect(["NothingListens", "TokenRefused"]).toContain((yield* notRunning(home)).reason._tag);
      }),
    60_000,
  );

  it.live(
    "keeps server.json and daemon.lock its owner's to read and write under a umask that strips the owner's bits, so the next daemon takes the home",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/home`;
        const lock = `${home}/state/daemon.lock`;
        const first = yield* started(root, home);
        yield* first.signal("SIGTERM");
        expect(yield* first.exited).toBe(0);
        yield* removed(lock);
        for (const _ of [1, 2]) {
          const daemon = yield* spawned({ args: ["--home", home, "daemon"], root, umask: "777" });
          yield* daemon.ready;
          yield* endpointOf(home);
          expect(yield* modeOf(serverFile(home))).toBe(0o600);
          expect(yield* modeOf(lock)).toBe(0o600);
          yield* daemon.signal("SIGTERM");
          expect(yield* daemon.exited).toBe(0);
          expect(yield* exists(serverFile(home))).toBe(false);
        }
      }),
    60_000,
  );

  it.live(
    "runs on --home given before or after the subcommand, resolves a relative one against its working directory, and never takes the home from PICO_HOME",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const env = { PICO_HOME: `${root}/env-home` };
        const homes = [
          [["--home", "before", "daemon"], "before"],
          [["daemon", "--home", "after"], "after"],
        ] as const;
        for (const [args, relative] of homes) {
          const home = `${root}/${relative}`;
          yield* withFirstParty(home);
          const daemon = yield* spawned({ args, root, env });
          yield* daemon.ready;
          const client = yield* clientOf(home);
          expect(yield* client.call("pico/transcript/list", {})).toStrictEqual(listed);
          expect(yield* failed(root, ["--home", relative, "daemon"])).toEqual({
            code: 75,
            stdout: "",
            stderr: `pico-daemon: another daemon holds ${home}\n`,
          });
        }
        expect(yield* exists(`${root}/env-home`)).toBe(false);
      }),
    60_000,
  );
});
