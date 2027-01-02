import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Host from "@usepico/host";
import { connect, readEndpoint } from "@usepico/server/client";

const main = `${import.meta.dirname}/../src/main.ts`;

const collected = (stream: ReadableStream<Uint8Array>) => {
  let text = "";
  const decoder = new TextDecoder();
  const done = (async () => {
    for await (const chunk of stream) text += decoder.decode(chunk, { stream: true });
  })();
  return { text: () => text, done };
};

// The real path, because a child's working directory is its real path and a relative --home resolves
// against it, while the temp dir may sit behind a symlink such as macOS's /var.
export const tempDir = Effect.flatMap(FileSystem.FileSystem, (fs) =>
  Effect.flatMap(fs.makeTempDirectoryScoped({ prefix: "pico-runtime-" }), fs.realPath),
).pipe(Effect.provide(BunFileSystem.layer));

// HOME is the test's own directory and the variables that move omp's directories off HOME are unset,
// so a test sees anything the runtime would make under HOME. BUN_INSTALL_CACHE_DIR is unset, so no
// test reaches the caller's real Bun cache. The colour variables are unset, so help output is plain
// text unless the runtime picks one up elsewhere.
const inherited = (root: string) => {
  const {
    PICO_HOME: _pico,
    NO_COLOR: _noColor,
    FORCE_COLOR: _forceColor,
    BUN_INSTALL_CACHE_DIR: _cache,
    ...rest
  } = Bun.env;
  const kept = Object.entries(rest).filter(([name]) => !/^(XDG_|PI_|OMP_)/u.test(name));
  return { ...Object.fromEntries(kept), HOME: root };
};

const readyLine = /^pico-daemon ready$/mu;

const fromSource = [process.execPath, main];

export const spawned = (options: {
  readonly args: ReadonlyArray<string>;
  readonly root: string;
  readonly runtime?: ReadonlyArray<string>;
  readonly env?: Readonly<Record<string, string>>;
  readonly umask?: string;
  readonly stdin?: "pipe" | "/dev/null" | "closed";
}) =>
  Effect.acquireRelease(
    Effect.sync(() =>
      Bun.spawn(
        [
          ...(options.umask === undefined && options.stdin !== "closed"
            ? []
            : [
                "/bin/sh",
                "-c",
                `${options.umask === undefined ? "" : `umask ${options.umask} && `}exec "$@"${options.stdin === "closed" ? " <&-" : ""}`,
                "sh",
              ]),
          ...(options.runtime ?? fromSource),
          ...options.args,
        ],
        {
          cwd: options.root,
          stdin: options.stdin === "pipe" ? "pipe" : Bun.file("/dev/null"),
          stdout: "pipe",
          stderr: "pipe",
          env: { ...inherited(options.root), ...options.env },
        },
      ),
    ),
    (child) =>
      Effect.promise(() => {
        child.kill("SIGKILL");
        return child.exited;
      }),
  ).pipe(
    Effect.map((child) => {
      const stdout = collected(child.stdout);
      const stderr = collected(child.stderr);
      return {
        pid: child.pid,
        stdout: stdout.text,
        stderr: stderr.text,
        exited: Effect.promise(async () => {
          const code = await child.exited;
          await Promise.all([stdout.done, stderr.done]);
          return code;
        }),
        signal: (signal: "SIGTERM" | "SIGINT" | "SIGKILL") => Effect.sync(() => child.kill(signal)),
        exitCode: () => child.exitCode,
        closeStdin: Effect.promise(async () => {
          if (typeof child.stdin === "object") await child.stdin.end();
        }),
        ready: Effect.gen(function* () {
          while (!readyLine.test(stdout.text()) && child.exitCode === null)
            yield* Effect.sleep("20 millis");
          if (!readyLine.test(stdout.text()))
            return yield* Effect.die(
              `the daemon exited ${child.exitCode} before it was ready: ${stderr.text()}`,
            );
        }),
      };
    }),
  );

export const finished = (options: Parameters<typeof spawned>[0]) =>
  Effect.gen(function* () {
    const child = yield* spawned(options);
    const code = yield* child.exited;
    return { code, stdout: child.stdout(), stderr: child.stderr() };
  });

// Each usage error with the text stderr names it by; --help beside an error must not hide it.
export const usageErrors = (root: string) => {
  const home = `${root}/home`;
  return [
    [["daemon"], "Missing required flag: --home"],
    [["version"], "Missing required flag: --home"],
    [[], "Missing required flag: --home"],
    [["--home"], "Missing value for flag --home"],
    [["version", "--home", ""], "Missing value for flag --home"],
    [["--help", "--home", ""], "Missing value for flag --home"],
    [["--home", home, "--home", `${root}/other`, "daemon"], "Expected: at most 1 value"],
    [["--home", home, "bogus"], 'Unknown subcommand "bogus"'],
    [["--help", "bogus"], 'Unknown subcommand "bogus"'],
    [["--home", home, "daemon", "--nope"], "Unrecognized flag: --nope"],
    [["daemon", "--help", "--nope"], "Unrecognized flag: --nope"],
    [["--nope", "-h"], "Unrecognized flag: --nope"],
    [["--home", home, "daemon", "extra"], 'Unexpected positional argument: "extra"'],
    [["-h", "version", "extra"], 'Unexpected positional argument: "extra"'],
    [["--home", home, "--version"], "Unrecognized flag: --version"],
    [["--home", home, "pair", "--nope"], "Unrecognized flag: --nope"],
    [["pair", "--help", "--nope"], "Unrecognized flag: --nope"],
    [["pair"], "Missing required flag: --home"],
    [["--home", home, "pair", "extra"], 'Unexpected positional argument: "extra"'],
    [["--home", home, "plugins"], ""],
    [["plugins", "check"], "Missing required flag: --home"],
    [["--home", home, "plugins", "nope"], 'Unknown subcommand "nope"'],
    [["plugins", "--help", "--nope"], "Unrecognized flag: --nope"],
    [["--home", home, "plugins", "check", "extra"], 'Unexpected positional argument: "extra"'],
    [["--home", home, "update", "--checkout"], "Missing value for flag --checkout"],
    [["--home", home, "update", "--checkout", ""], "Missing value for flag --checkout"],
    [["--home", home], ""],
  ] as const;
};

// How many times a finished run printed the help, in place of the help text itself.
export const shown = (run: { code: number; stdout: string; stderr: string }) => ({
  code: run.code,
  helps: run.stdout.split("USAGE").length - 1,
  stderr: run.stderr,
});

export const serverDir = (home: string) => Host.dataDir(home, "@usepico/server");

export const serverFile = (home: string) => `${serverDir(home)}/server.json`;

export const endpointOf = (home: string) => readEndpoint(serverDir(home));

export const clientOf = (home: string) => Effect.flatMap(endpointOf(home), connect);

export const createdOutcome = { _tag: "Success", output: { _tag: "Created" } };

// Creating a session loads pi-ai and pi-natives.
export const created = (home: string, id: string, cwd: string) =>
  Effect.flatMap(clientOf(home), (client) =>
    client.call(
      "pico/loop/create",
      { id, cwd, model: { provider: "anthropic", model: "claude-fable-5" } },
      { timeout: Duration.seconds(60) },
    ),
  ).pipe(Effect.scoped);

export const notRunning = (home: string) =>
  Effect.flip(Effect.asVoid(Effect.flatMap(readEndpoint(serverDir(home)), connect)));

export const fileText = (path: string) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.readFileString(path)).pipe(
    Effect.provide(BunFileSystem.layer),
  );

export const writeFile = (path: string, text: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    yield* fs.makeDirectory(path.slice(0, path.lastIndexOf("/")), { recursive: true });
    yield* fs.writeFileString(path, text);
  }).pipe(Effect.provide(BunFileSystem.layer));

export const removed = (path: string, recursive = false) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.remove(path, { recursive })).pipe(
    Effect.provide(BunFileSystem.layer),
  );

export const agedHours = (path: string, hours: number) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const time = (yield* Clock.currentTimeMillis) / 1000 - hours * 60 * 60;
    yield* fs.utimes(path, time, time);
  }).pipe(Effect.provide(BunFileSystem.layer));

export const exists = (path: string) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.exists(path)).pipe(
    Effect.provide(BunFileSystem.layer),
  );

export const modeOf = (path: string) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.stat(path)).pipe(
    Effect.map((info) => info.mode & 0o777),
    Effect.provide(BunFileSystem.layer),
  );

export const entries = (dir: string, options?: { readonly recursive: boolean }) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.readDirectory(dir, options)).pipe(
    Effect.map((names) => names.toSorted()),
    Effect.provide(BunFileSystem.layer),
  );
