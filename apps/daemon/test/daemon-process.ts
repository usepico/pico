import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as Schema from "effect/Schema";

const main = `${import.meta.dirname}/../src/main.ts`;

const collected = (stream: ReadableStream<Uint8Array>) => {
  let text = "";
  const decoder = new TextDecoder();
  const done = (async () => {
    for await (const chunk of stream) text += decoder.decode(chunk, { stream: true });
  })();
  return { text: () => text, done };
};

const until = (check: Effect.Effect<boolean>, what: string) =>
  Effect.gen(function* () {
    const deadline = (yield* Clock.currentTimeMillis) + 30_000;
    while (!(yield* check)) {
      if ((yield* Clock.currentTimeMillis) > deadline)
        return yield* Effect.die(`timed out waiting for ${what}`);
      yield* Effect.sleep("20 millis");
    }
  });

export const tempDir = Effect.flatMap(FileSystem.FileSystem, (fs) =>
  fs.makeTempDirectoryScoped({ prefix: "pico-daemon-" }),
).pipe(Effect.provide(BunFileSystem.layer));

// HOME is the test's own directory, so a daemon a test starts never reaches the user's ~/.pico-next.
const inherited = (root: string) => {
  const { PICO_HOME: _pico, ...rest } = Bun.env;
  return { ...rest, HOME: root };
};

const readyLine = /^pico-daemon ready 127\.0\.0\.1:(\d+)$/mu;

export const spawned = (options: {
  readonly args: ReadonlyArray<string>;
  readonly root: string;
  readonly env?: Readonly<Record<string, string>>;
  readonly umask?: string;
}) =>
  Effect.acquireRelease(
    Effect.sync(() =>
      Bun.spawn(
        [
          ...(options.umask === undefined
            ? []
            : ["/bin/sh", "-c", `umask ${options.umask} && exec "$@"`, "sh"]),
          process.execPath,
          main,
          ...options.args,
        ],
        {
          cwd: options.root,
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
        ready: Effect.gen(function* () {
          yield* until(
            Effect.sync(() => readyLine.test(stdout.text()) || child.exitCode !== null),
            "the ready line",
          );
          const port = readyLine.exec(stdout.text())?.[1];
          if (port === undefined)
            return yield* Effect.die(
              `the daemon exited ${child.exitCode} before it was ready: ${stderr.text()}`,
            );
          return Number(port);
        }),
      };
    }),
  );

const DaemonFile = Schema.fromJsonString(
  Schema.Struct({ pid: Schema.Number, port: Schema.Number, token: Schema.String }),
);

export const daemonFile = (home: string) => `${home}/state/daemon.json`;

export const readDaemonFile = (home: string) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.readFileString(daemonFile(home))).pipe(
    Effect.flatMap(Schema.decodeEffect(DaemonFile)),
    Effect.provide(BunFileSystem.layer),
  );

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

export const removed = (path: string) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.remove(path)).pipe(
    Effect.provide(BunFileSystem.layer),
  );

export const exists = (path: string) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.exists(path)).pipe(
    Effect.provide(BunFileSystem.layer),
  );

export const modeOf = (path: string) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.stat(path)).pipe(
    Effect.map((info) => info.mode & 0o777),
    Effect.provide(BunFileSystem.layer),
  );

export const statusOf = (port: number, path: string) =>
  HttpClient.get(`http://127.0.0.1:${port}${path}`).pipe(
    Effect.map((response) => response.status),
    Effect.provide(FetchHttpClient.layer),
  );

export const refused = (port: number) =>
  Effect.map(Effect.exit(statusOf(port, "/")), Exit.isFailure);
