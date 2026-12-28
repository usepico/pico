import * as Effect from "effect/Effect";
import * as Path from "effect/Path";
import { ExitCode as DaemonExit, reason } from "@usepico/daemon/exit-code";
import { checkConfig } from "@usepico/daemon/user-plugins";
import { release } from "../release.ts";
import { type LauncherStatus, launcherStatus } from "./launcher.ts";
import { failWith, type Target } from "./target.ts";

// The release pico-launcher starts next. The one that runs this command is the home's current release, so
// only a staged version needs its folder.
const nextRelease = (target: Target, status: LauncherStatus) =>
  Path.Path.useSync((path) => {
    const staged = status.staged?.version;
    return staged === undefined || staged === status.current
      ? release
      : path.join(target.home, "versions", staged);
  });

// Refuses with the exit code of a start that pico.toml makes fail, before anything is stopped or staged.
// The check reads the plugins of `staged` when the caller has a release to stage, and else of the
// release pico-launcher starts next.
export const refuseBadConfig = (
  target: Target,
  options: { readonly verb: "restarted" | "updated"; readonly staged?: string },
) =>
  Effect.gen(function* () {
    const status = yield* launcherStatus(target);
    const dir = options.staged ?? (yield* nextRelease(target, status));
    yield* checkConfig({ home: target.home, release: dir }).pipe(
      Effect.catchTag("BadConfig", (error) =>
        failWith(
          DaemonExit.badConfig,
          reason(error),
          status.launcher === null
            ? "pico was not started"
            : `pico was not ${options.verb} and keeps running`,
        ),
      ),
    );
  });
