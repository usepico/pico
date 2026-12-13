import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import {
  daemonFile,
  exists,
  fileText,
  modeOf,
  readDaemonFile,
  refused,
  removed,
  spawned,
  statusOf,
  tempDir,
  writeFile,
} from "../test/daemon-process.ts";

const started = (root: string, home: string) =>
  Effect.gen(function* () {
    const daemon = yield* spawned({ args: ["--home", home], root });
    const port = yield* daemon.ready;
    return { ...daemon, port };
  });

const failed = (root: string, args: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const daemon = yield* spawned({ args, root });
    const code = yield* Effect.timeout(daemon.exited, "20 seconds");
    return { code, stdout: daemon.stdout(), stderr: daemon.stderr() };
  });

describe("pico-daemon", () => {
  it.live(
    "boots an empty home: prints the report with every builtin on and then the ready line, writes daemon.json with its pid, port and token for its owner only, and answers 404 only to its token",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/home`;
        const daemon = yield* started(root, home);
        expect(daemon.stdout().split("\n")).toEqual([
          expect.stringMatching(/^@pico\/plugin-loop +pico\/loop +on$/u),
          expect.stringMatching(/^@pico\/plugin-models +pico\/models +on$/u),
          expect.stringMatching(/^@pico\/plugin-tools +pico\/tools +on$/u),
          expect.stringMatching(/^@pico\/plugin-transcript +pico\/transcript +on$/u),
          `pico-daemon ready 127.0.0.1:${daemon.port}`,
          "",
        ]);
        expect(daemon.stderr()).toContain("pico/transcript set up in");
        const file = yield* readDaemonFile(home);
        expect(file).toEqual({ pid: daemon.pid, port: daemon.port, token: expect.any(String) });
        expect(file.token).toMatch(/^[\w-]{43}$/u);
        expect(yield* modeOf(daemonFile(home))).toBe(0o600);

        const { port, token } = file;
        expect(yield* statusOf(port, "/")).toBe(401);
        expect(yield* statusOf(port, "/rpc?token=")).toBe(401);
        expect(yield* statusOf(port, `/rpc?token=${token.slice(1)}x`)).toBe(401);
        expect(yield* statusOf(port, `/?token=${token}`)).toBe(404);
        expect(yield* statusOf(port, `/rpc?token=${token}`)).toBe(404);
      }),
    60_000,
  );

  it.live(
    "exits 75 on a home another daemon holds, naming that daemon's pid, and leaves that daemon serving",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/home`;
        const first = yield* started(root, home);
        const before = yield* fileText(daemonFile(home));
        const { token } = yield* readDaemonFile(home);

        const second = yield* failed(root, ["--home", home]);
        expect(second).toEqual({
          code: 75,
          stdout: "",
          stderr: `pico-daemon: another daemon holds ${home}; the last daemon.json there names pid ${first.pid}\n`,
        });
        expect(yield* statusOf(first.port, `/?token=${token}`)).toBe(404);
        expect(yield* fileText(daemonFile(home))).toBe(before);
      }),
    60_000,
  );

  it.live.each(["SIGTERM", "SIGINT"] as const)(
    "shuts down on %s: exits 0, removes daemon.json, stops listening and frees the home for the next daemon",
    (signal) =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/home`;
        const first = yield* started(root, home);
        yield* first.signal(signal);
        expect(yield* first.exited).toBe(0);
        expect(first.stderr()).not.toContain("pico-daemon:");
        expect(yield* exists(daemonFile(home))).toBe(false);
        expect(yield* refused(first.port)).toBe(true);

        const third = yield* started(root, home);
        expect((yield* readDaemonFile(home)).pid).toBe(third.pid);
      }),
    60_000,
  );

  it.live(
    "takes the home of a daemon killed with SIGKILL and overwrites the daemon.json it left",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/home`;
        const killed = yield* started(root, home);
        const stale = yield* readDaemonFile(home);
        yield* killed.signal("SIGKILL");
        yield* killed.exited;

        const next = yield* started(root, home);
        const file = yield* readDaemonFile(home);
        expect(file).toEqual({ pid: next.pid, port: next.port, token: expect.any(String) });
        expect(file.token).not.toBe(stale.token);
      }),
    60_000,
  );

  it.live(
    "leaves daemon.json in place on shutdown when it holds another daemon's token",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/home`;
        const daemon = yield* started(root, home);
        const other = `{"pid":1,"port":1,"token":"${"a".repeat(43)}"}`;
        yield* writeFile(daemonFile(home), other);
        yield* daemon.signal("SIGTERM");
        expect(yield* daemon.exited).toBe(0);
        expect(yield* fileText(daemonFile(home))).toBe(other);
      }),
    60_000,
  );

  it.live(
    "exits 78 naming pico.toml when it does not parse, before it writes daemon.json or listens",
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
        expect(yield* exists(daemonFile(home))).toBe(false);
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
          expect.stringMatching(/^@pico\/plugin-tools +pico\/tools +on$/u),
          expect.stringMatching(/^@pico\/plugin-transcript +pico\/transcript +on$/u),
          `pico-daemon ready 127.0.0.1:${daemon.port}`,
          "",
        ]);
        const { token } = yield* readDaemonFile(home);
        expect(yield* statusOf(daemon.port, `/?token=${token}`)).toBe(404);
      }),
    60_000,
  );

  it.live(
    "keeps daemon.json and daemon.lock its owner's to read and write under a umask that strips the owner's bits, so the next daemon takes the home",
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
          expect(yield* modeOf(daemonFile(home))).toBe(0o600);
          expect(yield* modeOf(lock)).toBe(0o600);
          yield* daemon.signal("SIGTERM");
          expect(yield* daemon.exited).toBe(0);
          expect(yield* exists(daemonFile(home))).toBe(false);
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
        const named = yield* (yield* spawned({ args: ["--home", "named"], root, env })).ready;
        expect((yield* readDaemonFile(`${root}/named`)).port).toBe(named);

        const fromEnv = yield* (yield* spawned({ args: [], root, env })).ready;
        expect((yield* readDaemonFile(`${root}/env-home`)).port).toBe(fromEnv);

        const user = { HOME: `${root}/user` };
        const fallback = yield* (yield* spawned({ args: [], root, env: user })).ready;
        expect((yield* readDaemonFile(`${root}/user/.pico-next`)).port).toBe(fallback);

        const blank = { HOME: `${root}/blank`, PICO_HOME: "" };
        const unset = yield* (yield* spawned({ args: [], root, env: blank })).ready;
        expect((yield* readDaemonFile(`${root}/blank/.pico-next`)).port).toBe(unset);
      }),
    60_000,
  );
});
