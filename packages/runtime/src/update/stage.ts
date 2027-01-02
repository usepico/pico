import * as Effect from "effect/Effect";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import type { LauncherStatus } from "../lifecycle/launcher.ts";
import { ExitCode, failWith, type Target } from "../lifecycle/target.ts";

// pico-launcher moves `release` into versions/ and stages it, or says why it cannot.
export const staged = (target: Target, release: string) =>
  ChildProcessSpawner.ChildProcessSpawner.use((spawner) =>
    spawner.exitCode(
      ChildProcess.make(target.launcher, ["stage", "--home", target.home, release], {
        detached: false,
        stdin: "ignore",
        stdout: "inherit",
        stderr: "inherit",
      }),
    ),
  ).pipe(
    Effect.catchTag("PlatformError", (error) =>
      failWith(ExitCode.failure, `could not run ${target.launcher}: ${error.message}`),
    ),
    Effect.flatMap((code) => (code === 0 ? Effect.void : failWith(code))),
  );

export const alreadyAt = (version: string, status: LauncherStatus) => {
  if (version !== status.running && version !== status.current) return undefined;
  const staged = status.staged?.version;
  if (staged === undefined || staged === version) return `pico is already at ${version}`;
  return status.running === staged
    ? `${version} is already current, but pico runs ${staged} on trial`
    : `${version} is already current, but ${staged} is staged, so pico runs ${staged} when it next starts`;
};
