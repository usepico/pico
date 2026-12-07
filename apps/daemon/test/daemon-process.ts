import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as BunPath from "@effect/platform-bun/BunPath";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as Layer from "effect/Layer";
import { readDaemonFile } from "@pico/protocol";
import { type PluginName, writePlugins } from "./plugins.ts";

export const platform = Layer.mergeAll(BunFileSystem.layer, BunPath.layer, FetchHttpClient.layer);

const entries = {
  main: `${import.meta.dirname}/../src/main.ts`,
  fakeModels: `${import.meta.dirname}/fake-models.ts`,
  shortIdle: `${import.meta.dirname}/short-idle.ts`,
  smallRequests: `${import.meta.dirname}/small-requests.ts`,
  subscriber: `${import.meta.dirname}/subscriber.ts`,
};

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

// The daemon's default home and omp's directory are under HOME, so a daemon a test starts never sees
// the user's own, and starts with the environment a user's daemon has.
const inherited = () => {
  const { PICO_HOME: _home, PI_CONFIG_DIR: _omp, ...rest } = Bun.env;
  return { ...rest, HOME: Bun.env.TMPDIR ?? "/tmp" };
};

export type Signal = "SIGTERM" | "SIGINT" | "SIGSTOP" | "SIGCONT" | "SIGKILL";

export const spawned = (
  entry: keyof typeof entries,
  args: ReadonlyArray<string>,
  env: Readonly<Record<string, string>> = {},
) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const child = Bun.spawn([process.execPath, "--no-install", entries[entry], ...args], {
        cwd: Bun.env.TMPDIR ?? "/tmp",
        stdout: "pipe",
        stderr: "pipe",
        env: { ...inherited(), ...env },
      });
      return { child, stdout: collected(child.stdout), stderr: collected(child.stderr) };
    }),
    ({ child }) =>
      Effect.promise(() => {
        child.kill("SIGCONT");
        child.kill("SIGKILL");
        return child.exited;
      }),
  ).pipe(
    Effect.map(({ child, stdout, stderr }) => {
      const exited = Effect.promise(async () => {
        const code = await child.exited;
        await Promise.all([stdout.done, stderr.done]);
        return code;
      });
      return {
        pid: child.pid,
        stdout: stdout.text,
        stderr: stderr.text,
        exited,
        running: Effect.sync(() => child.exitCode === null && child.signalCode === null),
        kill: (signal: Signal) => child.kill(signal),
        signal: (signal: Signal) => Effect.sync(() => child.kill(signal)),
        printed: (text: string) =>
          until(
            Effect.sync(() => stdout.text().includes(text)),
            `${text} on stdout; stderr: ${stderr.text()}`,
          ),
        ready: Effect.gen(function* () {
          const line = /^pico-daemon ready ws:\/\/127\.0\.0\.1:(\d+)\/rpc\n/mu;
          yield* until(
            Effect.sync(() => line.test(stdout.text()) || child.exitCode !== null),
            "the ready line",
          );
          const port = line.exec(stdout.text())?.[1];
          if (port === undefined)
            return yield* Effect.die(
              new Error(
                `the daemon exited ${child.exitCode} before it was ready: ${stderr.text()}`,
              ),
            );
          return Number(port);
        }),
      };
    }),
  );

export const homeWith = (plugins: ReadonlyArray<PluginName> = []) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const home = yield* fs.makeTempDirectoryScoped({ prefix: "pico-daemon-" });
    yield* Effect.promise(() => writePlugins(home, plugins));
    return home;
  }).pipe(Effect.provide(platform));

export const markerIn = (home: string, name: string) => `${home}/data/probe/${name}`;

export const exists = (path: string) => Effect.promise(() => Bun.file(path).exists());

export const kindOf = (path: string) =>
  FileSystem.FileSystem.use((fs) => Effect.map(fs.lstat(path), ({ type }) => type)).pipe(
    Effect.provide(platform),
  );

export const linkAt = (target: string, path: string) =>
  FileSystem.FileSystem.use((fs) =>
    Effect.andThen(
      fs.makeDirectory(path.slice(0, path.lastIndexOf("/")), { recursive: true }),
      fs.symlink(target, path),
    ),
  ).pipe(Effect.provide(platform));

export const modeOf = (path: string) =>
  FileSystem.FileSystem.use((fs) => Effect.map(fs.stat(path), ({ mode }) => mode & 0o777)).pipe(
    Effect.provide(platform),
  );

export const daemonFileOf = (home: string) => readDaemonFile(home).pipe(Effect.provide(platform));

export const statusOf = (url: string) =>
  HttpClient.get(url).pipe(
    Effect.map((response) => response.status),
    Effect.provide(platform),
  );
