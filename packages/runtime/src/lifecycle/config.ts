import * as Effect from "effect/Effect";
import * as Path from "effect/Path";
import { ExitCode as DaemonExit, reason } from "@usepico/daemon/exit-code";
import { checkConfig } from "@usepico/daemon/user-plugins";
import { release } from "../release.ts";
import { type LauncherStatus, launcherStatus } from "./launcher.ts";
import { failWith, type Target } from "./target.ts";

// The releases pico-launcher may start: the home's current one, which is the one that runs this
// command, and a staged version, which a trial that keeps failing rolls back from to the current one.
const startable = (target: Target, status: LauncherStatus) =>
  Path.Path.useSync((path) => {
    const staged = status.staged?.version;
    return staged === undefined || staged === status.current
      ? [release]
      : [release, path.join(target.home, "versions", staged)];
  });

// Refuses with the exit code of a start that pico.toml makes fail, before anything is stopped or staged.
// The check reads the plugins of every release the launcher may start, or of the current one and
// `staged` when the caller has a release to stage.
export const refuseBadConfig = (
  target: Target,
  options: { readonly verb: "restarted" | "updated"; readonly staged?: string },
) =>
  Effect.gen(function* () {
    const status = yield* launcherStatus(target);
    const releases =
      options.staged === undefined ? yield* startable(target, status) : [release, options.staged];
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
