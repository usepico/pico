import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { lifecycle } from "../lifecycle/commands.ts";
import { launcherStatus } from "../lifecycle/launcher.ts";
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

// Stages a built pico-runtime and, when pico runs for the home, restarts it so the build goes on trial.
export const installed = (target: Target, built: Built) =>
  Effect.gen(function* () {
    const status = yield* launcherStatus(target);
    const old = status.running ?? status.current ?? "none";
    if (built.version === status.running || built.version === status.current)
      return yield* Console.log(`pico is already at ${built.version}`);
    yield* staged(target, built.file);
    if (status.launcher === null)
      return yield* Console.log(
        `pico is not running for ${target.home}; the next \`pico start\` runs ${built.version} (now ${old})`,
      );
    yield* lifecycle.restart.run(target);
    const after = yield* launcherStatus(target);
    if (after.running !== built.version) {
      const log = yield* logOf(target.home);
      return yield* failWith(
        ExitCode.failure,
        `${built.version} did not start, so pico-launcher runs ${after.running ?? "nothing"} instead; see ${log}`,
      );
    }
    yield* Console.log(`pico updated to ${built.version} (from ${old})`);
  });

export const update = (target: Target, checkout: string) =>
  Effect.scoped(
    Effect.flatMap(builtFrom(checkout, target.home), (built) => installed(target, built)),
  );
