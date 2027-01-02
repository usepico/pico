import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { rolledBackVersion } from "@usepico/daemon/failed-starts";
import { launcherStatus } from "../lifecycle/launcher.ts";
import { rollbackText } from "../lifecycle/rollback.ts";
import { logOf } from "../lifecycle/start.ts";
import { ExitCode, failWith, type Target } from "../lifecycle/target.ts";

// Fails with the reasons when pico, after a restart, runs a version other than `version`.
export const confirmRunning = (target: Target, version: string) =>
  Effect.gen(function* () {
    const after = yield* launcherStatus(target);
    if (after.running === version) return;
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
  });
