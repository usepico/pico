import * as Clock from "effect/Clock";
import * as Console from "effect/Console";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import { launcherStatus } from "./launcher.ts";
import { ExitCode, failWith, type Target } from "./target.ts";

// pico-launcher gives its daemon 10 seconds to stop and its output 10 more to drain.
const stopWait = Duration.minutes(1);
const poll = Duration.millis(100);

// A launcher that exits between the status read and the signal is already stopped.
const terminated = (pid: number) =>
  Effect.suspend(() => {
    try {
      process.kill(pid, "SIGTERM");
      return Effect.void;
    } catch (error) {
      return error instanceof Error && "code" in error && error.code === "ESRCH"
        ? Effect.void
        : failWith(
            ExitCode.failure,
            `could not signal pico-launcher (pid ${pid}): ${String(error)}`,
          );
    }
  });

// Another start may take the home as soon as this launcher exits, so the wait ends at its pid.
export const untilStopped = (target: Target, pid: number) =>
  Effect.gen(function* () {
    const deadline = (yield* Clock.currentTimeMillis) + Duration.toMillis(stopWait);
    let status = yield* launcherStatus(target);
    while (status.launcher?.pid === pid) {
      if ((yield* Clock.currentTimeMillis) > deadline)
        return yield* failWith(
          ExitCode.failure,
          `pico-launcher (pid ${pid}) did not exit within ${Duration.format(stopWait)}`,
        );
      yield* Effect.sleep(poll);
      status = yield* launcherStatus(target);
    }
    return status;
  });

export const stop = (target: Target) =>
  Effect.gen(function* () {
    const status = yield* launcherStatus(target);
    if (status.launcher === null)
      return yield* Console.log(`pico is not running for ${target.home}`);
    yield* Console.log(`stopping pico for ${target.home}`);
    yield* terminated(status.launcher.pid);
    yield* untilStopped(target, status.launcher.pid);
    yield* Console.log("pico stopped");
  });
