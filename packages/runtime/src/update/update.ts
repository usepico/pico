import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { refuseBadConfig } from "../lifecycle/config.ts";
import { lifecycle } from "../lifecycle/commands.ts";
import { type LauncherStatus, launcherStatus } from "../lifecycle/launcher.ts";
import { rolledBackVersion } from "@usepico/daemon/failed-starts";
import { rollbackText } from "../lifecycle/rollback.ts";
import { logOf } from "../lifecycle/start.ts";
import { ExitCode, failWith, type Target } from "../lifecycle/target.ts";
import { type Built, builtFrom } from "./checkout.ts";

const staged = (target: Target, release: string) =>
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

const alreadyAt = (version: string, status: LauncherStatus) => {
  if (version !== status.running && version !== status.current) return undefined;
  const staged = status.staged?.version;
  if (staged === undefined || staged === version) return `pico is already at ${version}`;
  return status.running === staged
    ? `${version} is already current, but pico runs ${staged} on trial`
    : `${version} is already current, but ${staged} is staged, so pico runs ${staged} when it next starts`;
};

const installed = (target: Target, built: Built) =>
  Effect.gen(function* () {
    const { release, version } = built;
    const status = yield* launcherStatus(target);
    const already = alreadyAt(version, status);
    if (already !== undefined) return yield* Console.log(already);
    const old = status.running ?? status.current ?? "none";
    if (status.launcher !== null)
      yield* refuseBadConfig(target, { verb: "updated", staged: release });
    yield* staged(target, release);
    if (status.launcher === null)
      return yield* Console.log(
        `pico is not running for ${target.home}; the next \`usepico start\` runs ${version} (now ${old})`,
      );
    yield* lifecycle.restart.run(target);
    const after = yield* launcherStatus(target);
    if (after.running !== version) {
      const runs = `pico-launcher runs ${after.running ?? "nothing"} instead`;
      const record = yield* rollbackText(target.home);
      const about = Option.isSome(record) ? yield* rolledBackVersion(record.value) : Option.none();
      if (Option.getOrUndefined(about) === version)
        return yield* failWith(ExitCode.failure, `${version} did not start, so ${runs}`);
      const log = yield* logOf(target.home);
      return yield* failWith(
        ExitCode.failure,
        `${version} did not start, so ${runs}; the launcher's output is in ${log}`,
      );
    }
    yield* Console.log(`pico updated to ${version} (from ${old})`);
  });

export const update = (target: Target, checkout: string) =>
  Effect.scoped(
    Effect.flatMap(builtFrom(checkout, target.home), (built) => installed(target, built)),
  );
