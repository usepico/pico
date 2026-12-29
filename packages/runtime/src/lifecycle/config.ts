import * as Effect from "effect/Effect";
import * as Path from "effect/Path";
import { ExitCode as DaemonExit, reason } from "@usepico/daemon/exit-code";
import { checkConfig } from "@usepico/daemon/user-plugins";
import { type LauncherStatus, launcherStatus } from "./launcher.ts";
import { failWith, type Target } from "./target.ts";

// The releases pico-launcher may start: the home's current version, which a failing trial rolls back
// to, and a staged version. The release that runs this command is the staged one during a trial, so
// it says nothing about the current one.
const startable = (target: Target, status: LauncherStatus) =>
  Path.Path.useSync((path) => {
    const versions = [status.current, status.staged?.version].filter(
      (version): version is string => version !== null && version !== undefined,
    );
    return [...new Set(versions)].map((version) => path.join(target.home, "versions", version));
  });

// Refuses with the exit code of a start that pico.toml makes fail, before anything is stopped or staged.
// The check reads the plugins of every release the launcher may start, or of the current version and
// `staged` when the caller has a release to stage.
export const refuseBadConfig = (
  target: Target,
  options: { readonly verb: "restarted" | "updated"; readonly staged?: string },
) =>
  Effect.gen(function* () {
    const status = yield* launcherStatus(target);
    const [current] = yield* startable(target, { ...status, staged: null });
    const releases =
      options.staged === undefined
        ? yield* startable(target, status)
        : [...(current === undefined ? [] : [current]), options.staged];
    yield* Effect.forEach(
      releases,
      (dir) =>
        checkConfig({ home: target.home, release: dir }).pipe(
          Effect.catchTag("BadConfig", (error) =>
            failWith(
              DaemonExit.badConfig,
              reason(error),
              status.launcher === null
                ? "pico was not started"
                : `pico was not ${options.verb} and keeps running`,
            ),
          ),
        ),
      { discard: true },
    );
  });
