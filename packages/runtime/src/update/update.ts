import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { lifecycle } from "../lifecycle/commands.ts";
import { type LauncherStatus, launcherStatus } from "../lifecycle/launcher.ts";
import { logOf } from "../lifecycle/start.ts";
import { ExitCode, failWith, type Target } from "../lifecycle/target.ts";
import { type Built, builtFrom } from "./checkout.ts";

const staged = (target: Target, file: string) =>
  ChildProcessSpawner.ChildProcessSpawner.use((spawner) =>
    spawner.exitCode(
      ChildProcess.make(target.launcher, ["stage", "--home", target.home, file], {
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

const alreadyAt = (version: string, status: LauncherStatus) => {
  if (version !== status.running && version !== status.current) return undefined;
  const staged = status.staged?.version;
  if (staged === undefined || staged === version) return `pico is already at ${version}`;
  return status.running === staged
    ? `${version} is already current, but pico runs ${staged} on trial`
    : `${version} is already current, but ${staged} is staged, so pico runs ${staged} when it next starts`;
};

export const installed = (target: Target, built: Built) =>
  Effect.gen(function* () {
    const status = yield* launcherStatus(target);
    const old = status.running ?? status.current ?? "none";
    const already = alreadyAt(built.version, status);
    if (already !== undefined && built.pluginsLoaded) return yield* Console.log(already);
    if (already === undefined) yield* staged(target, built.file);
    if (status.launcher === null)
      return yield* Console.log(
        already === undefined
          ? `pico is not running for ${target.home}; the next \`pico start\` runs ${built.version} (now ${old})`
          : `${already}; pico is not running for ${target.home}, and the next \`pico start\` loads the new plugins`,
      );
    const expected =
      already === undefined ? built.version : (status.staged?.version ?? status.running);
    if (expected !== built.version && expected !== status.running) yield* Console.log(already);
    yield* lifecycle.restart.run(target);
    const after = yield* launcherStatus(target);
    if (after.running !== expected) {
      const log = yield* logOf(target.home);
      return yield* failWith(
        ExitCode.failure,
        `${expected} did not start, so pico-launcher runs ${after.running ?? "nothing"} instead; see ${log}`,
      );
    }
    yield* Console.log(
      already === undefined
        ? `pico updated to ${built.version} (from ${old})`
        : `pico restarted on ${expected} with the new plugins`,
    );
  });

export const update = (target: Target, checkout: string) =>
  Effect.scoped(
    Effect.flatMap(builtFrom(checkout, target.home), (built) => installed(target, built)),
  );
