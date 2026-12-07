import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as BunPath from "@effect/platform-bun/BunPath";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { readDaemonFile } from "@pico/protocol";
import { type PluginName, writePlugins } from "./plugins.ts";

const platform = Layer.merge(BunFileSystem.layer, BunPath.layer);

export const cliMain = `${import.meta.dirname}/../src/main.ts`;
export const daemonMain = `${import.meta.dirname}/../../daemon/src/main.ts`;
export const shortStepsDaemon = `${import.meta.dirname}/../../daemon/test/short-steps.ts`;
export const mediumStepsDaemon = `${import.meta.dirname}/../../daemon/test/medium-steps.ts`;

const collected = (stream: ReadableStream<Uint8Array>) => {
  let text = "";
  const decoder = new TextDecoder();
  const done = (async () => {
    for await (const chunk of stream) text += decoder.decode(chunk, { stream: true });
  })();
  return { text: () => text, done };
};

export const until = (
  check: Effect.Effect<boolean, unknown, never>,
  what: string,
  within: Duration.Input = "20 seconds",
) =>
  Effect.gen(function* () {
    const deadline =
      (yield* Clock.currentTimeMillis) + Duration.toMillis(Duration.fromInputUnsafe(within));
    while (!(yield* check)) {
      if ((yield* Clock.currentTimeMillis) > deadline)
        return yield* Effect.die(new Error(`timed out waiting for ${what}`));
      yield* Effect.sleep("20 millis");
    }
  });

// HOME points at a temporary directory, so no process a test starts sees the user's own ~/.pico-next.
const inherited = (root: string) => {
  const { PICO_HOME: _ignored, ...rest } = Bun.env;
  return { ...rest, HOME: root };
};

export type Signal = "SIGTERM" | "SIGINT" | "SIGSTOP" | "SIGCONT" | "SIGKILL";

// Killing bash leaves the other processes of its pipeline running, so each child leads its own
// process group and the release signals the whole group. The group is gone once all of it exited.
const signalGroup = (leader: number, signal: Signal) =>
  Effect.ignore(Effect.try(() => process.kill(-leader, signal)));

// "pipe" gives the child a stdin that stays open and never gets a byte.
export type Stdin = "ignore" | "pipe" | Uint8Array;

export const spawned = (
  command: ReadonlyArray<string>,
  root: string,
  env: Readonly<Record<string, string>> = {},
  stdin: Stdin = "ignore",
) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const child = Bun.spawn([...command], {
        cwd: root,
        stdin,
        stdout: "pipe",
        stderr: "pipe",
        env: { ...inherited(root), ...env },
        detached: true,
      });
      return { child, stdout: collected(child.stdout), stderr: collected(child.stderr) };
    }),
    ({ child }) =>
      signalGroup(child.pid, "SIGCONT").pipe(
        Effect.andThen(signalGroup(child.pid, "SIGKILL")),
        Effect.andThen(Effect.promise(() => child.exited)),
      ),
  ).pipe(
    Effect.map(({ child, stdout, stderr }) => ({
      pid: child.pid,
      stdout: stdout.text,
      stderr: stderr.text,
      exited: Effect.promise(async () => {
        const code = await child.exited;
        await Promise.all([stdout.done, stderr.done]);
        return code;
      }),
      running: Effect.sync(() => child.exitCode === null && child.signalCode === null),
      signal: (signal: Signal) => Effect.sync(() => child.kill(signal)),
      printed: (text: string) =>
        until(
          Effect.sync(() => stdout.text().includes(text)),
          `${text} on stdout; stderr: ${stderr.text()}`,
        ),
    })),
  );

export const homeWith = (plugins: ReadonlyArray<PluginName> = ["smoke"]) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const root = yield* fs.makeTempDirectoryScoped({ prefix: "pico-agent-" });
    const home = `${root}/home`;
    yield* Effect.promise(() => writePlugins(home, plugins));
    return { root, home };
  }).pipe(Effect.provide(platform));

export const daemonOn = (home: { readonly root: string; readonly home: string }) =>
  Effect.gen(function* () {
    const daemon = yield* spawned(
      [process.execPath, "--no-install", daemonMain, "--home", home.home],
      home.root,
    );
    yield* until(
      Effect.map(
        daemon.running,
        (running) => !running || /^pico-daemon ready /mu.test(daemon.stdout()),
      ),
      "the daemon's ready line",
    );
    if (!/^pico-daemon ready /mu.test(daemon.stdout()))
      return yield* Effect.die(new Error(`the daemon did not start: ${daemon.stderr()}`));
    return daemon;
  });

export const agent = (
  root: string,
  args: ReadonlyArray<string>,
  env: Readonly<Record<string, string>> = {},
  stdin: Stdin = "ignore",
) => spawned([process.execPath, "--no-install", cliMain, ...args], root, env, stdin);

export const ran = (
  root: string,
  args: ReadonlyArray<string>,
  env: Readonly<Record<string, string>> = {},
  stdin: Stdin = "ignore",
) =>
  Effect.scoped(
    Effect.gen(function* () {
      const cli = yield* agent(root, args, env, stdin);
      const code = yield* cli.exited;
      return { code, stdout: cli.stdout(), stderr: cli.stderr() };
    }),
  );

// The root directory opened read-only as stdin or stdout: reading it fails with EISDIR, and every
// write to it fails with EBADF.
const ranWithDirectoryAs = (fd: 0 | 1) => (root: string, args: ReadonlyArray<string>) =>
  Effect.scoped(
    Effect.gen(function* () {
      const cli = yield* spawned(
        [
          "bash",
          "-c",
          `exec "$@" ${fd}<"$0"`,
          root,
          process.execPath,
          "--no-install",
          cliMain,
          ...args,
        ],
        root,
      );
      const code = yield* cli.exited;
      return { code, stderr: cli.stderr() };
    }),
  );

export const ranWithDirectoryStdin = ranWithDirectoryAs(0);
export const ranWithUnwritableStdout = ranWithDirectoryAs(1);

export const parsedJson = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Unknown));

export const daemonFileOf = (home: string) => readDaemonFile(home).pipe(Effect.provide(platform));

export const exists = (path: string) => Effect.promise(() => Bun.file(path).exists());

export const markerIn = (home: string, name: string) => `${home}/data/smoke/${name}`;

export const exitedWithin = (process: { readonly exited: Effect.Effect<number> }, since: number) =>
  Effect.gen(function* () {
    const code = yield* process.exited;
    return { code, millis: (yield* Clock.currentTimeMillis) - since };
  });
