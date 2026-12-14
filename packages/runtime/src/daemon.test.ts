import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { connect, readEndpoint } from "@pico/plugin-server/client";
import {
  clientOf,
  endpointOf,
  exists,
  fileText,
  modeOf,
  notRunning,
  removed,
  serverDir,
  serverFile,
  spawned,
  tempDir,
  writeFile,
} from "../test/runtime-process.ts";

const started = (root: string, home: string) =>
  Effect.gen(function* () {
    const daemon = yield* spawned({ args: ["--home", home], root });
    yield* daemon.ready;
    return daemon;
  });

const failed = (root: string, args: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const daemon = yield* spawned({ args, root });
    const code = yield* Effect.timeout(daemon.exited, "20 seconds");
    return { code, stdout: daemon.stdout(), stderr: daemon.stderr() };
  });

const listed = { _tag: "Success", output: [] };

describe("pico-daemon", () => {
  it.live(
    "boots an empty home: prints the report with every builtin on and then the ready line, writes no daemon.json, and a client finds pico/server through the home's data dir",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/home`;
        const daemon = yield* started(root, home);
        expect(daemon.stdout().split("\n")).toEqual([
          expect.stringMatching(/^@pico\/plugin-loop +pico\/loop +on$/u),
          expect.stringMatching(/^@pico\/plugin-models +pico\/models +on$/u),
          expect.stringMatching(/^@pico\/plugin-server +pico\/server +on$/u),
          expect.stringMatching(/^@pico\/plugin-tools +pico\/tools +on$/u),
          expect.stringMatching(/^@pico\/plugin-transcript +pico\/transcript +on$/u),
          "pico-daemon ready",
          "",
        ]);
        expect(daemon.stderr()).toContain("pico/transcript set up in");
        const client = yield* clientOf(home);
        expect(yield* client.call("pico/transcript/list", {})).toStrictEqual(listed);
        expect(yield* exists(`${home}/state/daemon.json`)).toBe(false);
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

        const second = yield* failed(root, ["--home", home]);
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
        expect(
          (yield* Effect.flip(
            connect(endpoint).pipe(Effect.catchTag("ProtocolMismatch", Effect.die)),
          )).reason,
        ).toStrictEqual({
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
        yield* endpointOf(home, stale.token);
        const client = yield* clientOf(home);
        expect(yield* client.call("pico/transcript/list", {})).toStrictEqual(listed);
      }),
    60_000,
  );

  it.live(
    "exits 78 naming pico.toml when it does not parse, before it writes server.json",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/home`;
        yield* writeFile(`${home}/user/pico.toml`, "[plugins\n");
        const daemon = yield* failed(root, ["--home", home]);
        expect(daemon).toEqual({
          code: 78,
          stdout: "",
          stderr: expect.stringMatching(
            new RegExp(
              `^pico-daemon: ${RegExp.escape(`${home}/user/pico.toml`)}: [^\\n]+\\n$`,
              "u",
            ),
          ),
        });
        expect(yield* exists(serverFile(home))).toBe(false);
      }),
    60_000,
  );

  it.live(
    "keeps a reason that spans lines on its one stderr line",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/home`;
        yield* writeFile(`${home}/user/pico.toml`, '[plugins]\n"line\\nbreak" = 1\n');
        const daemon = yield* failed(root, ["--home", home]);
        expect(daemon).toEqual({
          code: 78,
          stdout: "",
          stderr: expect.stringMatching(/^pico-daemon: [^\n]*"line\\nbreak"[^\n]*\n$/u),
        });
      }),
    60_000,
  );

  it.live(
    "runs with a plugin its settings turn off, and the report says why",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/home`;
        yield* writeFile(
          `${home}/user/pico.toml`,
          '[plugins."@pico/plugin-models"]\nauthFile = 3\n',
        );
        const daemon = yield* started(root, home);
        expect(daemon.stdout().split("\n")).toEqual([
          expect.stringMatching(
            /^@pico\/plugin-loop +pico\/loop +off +it requires pico\/models, which is not on$/u,
          ),
          expect.stringMatching(
            /^@pico\/plugin-models +pico\/models +off +bad settings: authFile: Expected string/u,
          ),
          expect.stringMatching(/^@pico\/plugin-server +pico\/server +on$/u),
          expect.stringMatching(/^@pico\/plugin-tools +pico\/tools +on$/u),
          expect.stringMatching(/^@pico\/plugin-transcript +pico\/transcript +on$/u),
          "pico-daemon ready",
          "",
        ]);
        const client = yield* clientOf(home);
        expect(yield* client.call("pico/transcript/list", {})).toStrictEqual(listed);
      }),
    60_000,
  );

  it.live(
    "runs with pico/server disabled in pico.toml, says so in the report, and a client finds it not running",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/home`;
        yield* writeFile(
          `${home}/user/pico.toml`,
          '[plugins."@pico/plugin-server"]\nenabled = false\n',
        );
        const daemon = yield* started(root, home);
        expect(daemon.stdout().split("\n")).toEqual([
          expect.stringMatching(/^@pico\/plugin-loop +pico\/loop +on$/u),
          expect.stringMatching(/^@pico\/plugin-models +pico\/models +on$/u),
          expect.stringMatching(
            /^@pico\/plugin-server +pico\/server +off +disabled in pico\.toml$/u,
          ),
          expect.stringMatching(/^@pico\/plugin-tools +pico\/tools +on$/u),
          expect.stringMatching(/^@pico\/plugin-transcript +pico\/transcript +on$/u),
          "pico-daemon ready",
          "",
        ]);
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
          '[plugins."@pico/plugin-server"]\nenabled = false\n',
        );
        const daemon = yield* started(root, home);
        expect(daemon.stdout()).toMatch(
          /^@pico\/plugin-server +pico\/server +off +disabled in pico\.toml$/mu,
        );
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
          const daemon = yield* spawned({ args: ["--home", home], root, umask: "777" });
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
    "exits 64 on an argument it does not take and on --home without a value, before it touches a home",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const cases = [
          [["--port", "4000"], "unknown option '--port'"],
          [["serve"], "unexpected argument 'serve'"],
          [["--home", `${root}/home`, "--port"], "unknown option '--port'"],
          [["--home", `${root}/home`, "extra"], "unexpected argument 'extra'"],
          [["--home", `${root}/a`, "--home", `${root}/b`], "option '--home' cannot be given twice"],
          [["--home"], "option '--home' requires an argument"],
          [["--home", ""], "option '--home' requires an argument"],
        ] as const;
        for (const [args, reason] of cases)
          expect(yield* failed(root, args)).toEqual({
            code: 64,
            stdout: "",
            stderr: `pico-daemon: ${reason}\n`,
          });
        expect(yield* exists(`${root}/.pico-next`)).toBe(false);
        expect(yield* exists(`${root}/home`)).toBe(false);
      }),
    60_000,
  );

  it.live(
    "exits 1 with the reason when the home cannot be made",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        yield* writeFile(`${root}/home`, "a file, not a home\n");
        const daemon = yield* failed(root, ["--home", `${root}/home`]);
        expect(daemon).toEqual({
          code: 1,
          stdout: "",
          stderr: expect.stringMatching(/^pico-daemon: [^\n]*\/home[^\n]*\n$/u),
        });
      }),
    60_000,
  );

  it.live(
    "runs on --home, else a non-empty PICO_HOME, else ~/.pico-next, and resolves a relative one against its working directory",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const env = { PICO_HOME: "env-home" };
        const homes = [
          [{ args: ["--home", "named"], root, env }, `${root}/named`],
          [{ args: [], root, env }, `${root}/env-home`],
          [{ args: [], root, env: { HOME: `${root}/user` } }, `${root}/user/.pico-next`],
          [
            { args: [], root, env: { HOME: `${root}/blank`, PICO_HOME: "" } },
            `${root}/blank/.pico-next`,
          ],
        ] as const;
        for (const [options, home] of homes) {
          const daemon = yield* spawned(options);
          yield* daemon.ready;
          const client = yield* clientOf(home);
          expect(yield* client.call("pico/transcript/list", {})).toStrictEqual(listed);
        }
      }),
    60_000,
  );
});
