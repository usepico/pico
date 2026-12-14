import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import type * as PlatformError from "effect/PlatformError";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { ExitCode, failWith, launcherVariable, type Target } from "./target.ts";

const Pid = Schema.Int;

export const LauncherStatus = Schema.Struct({
  current: Schema.NullOr(Schema.String),
  previous: Schema.NullOr(Schema.String),
  staged: Schema.NullOr(Schema.Struct({ version: Schema.String, attempts: Schema.Int })),
  running: Schema.NullOr(Schema.String),
  launcher: Schema.NullOr(
    Schema.Struct({
      pid: Pid,
      daemon: Schema.NullOr(Schema.Struct({ pid: Pid, ready: Schema.Boolean })),
    }),
  ),
  exited: Schema.NullOr(Schema.Struct({ pid: Pid, code: Schema.Int })),
});
export type LauncherStatus = typeof LauncherStatus.Type;

const decodeStatus = Schema.decodeUnknownEffect(Schema.fromJsonString(LauncherStatus));

export interface Ran {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

const text = (stream: Stream.Stream<Uint8Array, PlatformError.PlatformError>) =>
  Stream.mkString(Stream.decodeText(stream));

export const ran = (command: ChildProcess.StandardCommand) =>
  Effect.scoped(
    Effect.gen(function* () {
      const handle = yield* ChildProcessSpawner.ChildProcessSpawner.use((spawner) =>
        spawner.spawn(command),
      );
      const [stdout, stderr, code] = yield* Effect.all(
        [text(handle.stdout), text(handle.stderr), handle.exitCode],
        { concurrency: "unbounded" },
      );
      return { code: Number(code), stdout, stderr } satisfies Ran;
    }),
  ).pipe(
    Effect.catchTag("PlatformError", (error) =>
      failWith(ExitCode.failure, `could not run ${command.command}: ${error.message}`),
    ),
  );

export const launcherStatus = (target: Target) =>
  Effect.gen(function* () {
    const run = yield* ran(
      ChildProcess.make(target.launcher, ["status", "--home", target.home], { stdin: "ignore" }),
    );
    if (run.code !== 0) {
      if (run.stderr !== "") yield* Console.error(run.stderr.trimEnd());
      return yield* failWith(run.code);
    }
    return yield* decodeStatus(run.stdout.trim()).pipe(
      Effect.catchTag("SchemaError", (error) =>
        failWith(
          ExitCode.failure,
          `${target.launcher} status printed what pico does not read: ${error.message}`,
        ),
      ),
    );
  });

// The launcher outlives this command: its own session, no stdin, its output appended to the log.
const backgroundCommand = (target: Target, log: string) => {
  const options = {
    cwd: target.home,
    detached: true,
    windowsHide: true,
    stdin: "ignore",
    stdout: "ignore",
    stderr: "ignore",
    extendEnv: true,
    env: { [launcherVariable]: undefined },
  } as const;
  return process.platform === "win32"
    ? ChildProcess.make(windowsCommandLine(target.launcher, target.home, log), {
        ...options,
        shell: true,
      })
    : ChildProcess.make(
        "/bin/sh",
        ["-c", 'exec "$0" --home "$1" >>"$2" 2>&1', target.launcher, target.home, log],
        options,
      );
};

export const windowsCommandLine = (launcher: string, home: string, log: string) =>
  `"${launcher}" --home "${home}" >> "${log}" 2>&1`;

export const spawnBackground = (target: Target, log: string) =>
  Effect.gen(function* () {
    const handle = yield* ChildProcessSpawner.ChildProcessSpawner.use((spawner) =>
      spawner.spawn(backgroundCommand(target, log)),
    );
    yield* Effect.asVoid(handle.unref);
    return handle;
  }).pipe(
    Effect.catchTag("PlatformError", (error) =>
      failWith(ExitCode.failure, `could not start ${target.launcher}: ${error.message}`),
    ),
  );
