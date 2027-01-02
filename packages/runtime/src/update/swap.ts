import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { decodeIndex, differences } from "@usepico/release-blob";
import { type LauncherStatus, launcherStatus } from "../lifecycle/launcher.ts";
import { stopThenStart } from "../lifecycle/restart.ts";
import { stop } from "../lifecycle/stop.ts";
import { start } from "../lifecycle/start.ts";
import { ExitCode, failWith, type Target } from "../lifecycle/target.ts";
import {
  completeDownload,
  folderOf,
  folders,
  indexFile,
  installedDir,
  oldDir,
  type Part,
  versionDir,
} from "./download.ts";
import { removal } from "./broken.ts";
import { confirmRunning } from "./ran.ts";
import { staged } from "./stage.ts";
import { onlyWindowCode, windowOpen } from "./window.ts";

// Whether `version` runs, is staged, or is the current one: the launcher starts it, or falls back to it.
const startable = (status: LauncherStatus, version: string) =>
  [status.running, status.staged?.version, status.current].includes(version);

const removed = (path: string) => Effect.ignore(removal(path));

// A `pico-launcher stage` that an earlier, killed update started may still move the release out of the folder, and a
// removal in place would delete what that release holds on its way. A rename takes the folder out of its way first.
const discarded = (path: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    yield* removed(`${path}.removing`);
    yield* fs.rename(path, `${path}.removing`);
    yield* removed(`${path}.removing`);
  }).pipe(Effect.ignore);

const entries = (dir: string) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.readDirectory(dir)).pipe(
    Effect.orElseSucceed((): ReadonlyArray<string> => []),
  );

const exists = (path: string) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.exists(path)).pipe(
    Effect.orElseSucceed(() => false),
  );

// Puts `from` at `to`, so that `to` exists at every instant where the system allows it. Windows can rename a running
// program but not overwrite it, so the file there moves to `aside` first.
const put = (from: string, to: string, aside: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    if (process.platform === "win32" && (yield* exists(to))) yield* fs.rename(to, aside);
    yield* fs.rename(from, to);
  });

// Puts back what an update moved aside, and removes the download, whose bin/ and app/ may be in the home now. Each
// step is one rename, and what the old files need is read from what is on disk, so an interruption at any point
// leaves the next call to finish it.
const restored = (home: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const old = yield* oldDir(home);
    const bin = yield* installedDir(home, "bin");
    for (const name of yield* entries(`${old}/bin`)) {
      if (name.endsWith(".replaced")) continue;
      yield* put(`${old}/bin/${name}`, `${bin}/${name}`, `${old}/bin/${name}.replaced`);
    }
    const app = yield* installedDir(home, "app");
    if (yield* exists(`${old}/app`)) {
      yield* fs.remove(app, { recursive: true, force: true });
      yield* fs.rename(`${old}/app`, app);
    }
  });

const dropped = (home: string) =>
  Effect.gen(function* () {
    for (const { version } of yield* folders(home)) {
      yield* discarded(yield* folderOf(home, version));
      yield* discarded(yield* folderOf(home, version, true));
    }
  });

// Called with the update lock held, before anything is downloaded. An earlier update that was cut short left `old`: when
// its version runs or starts next, its files are finished with, and otherwise the old ones go back and its download
// goes, since the parts it took into the home are gone from it. A download of the version that runs or starts next has
// nothing left to give.
export const settle = (target: Target) =>
  Effect.uninterruptible(
    Effect.gen(function* () {
      const { home } = target;
      const status = yield* launcherStatus(target);
      const found = yield* folders(home);
      const old = yield* oldDir(home);
      if (yield* exists(old)) {
        if (found.every(({ version }) => startable(status, version))) {
          yield* removed(old);
        } else {
          yield* restored(home);
          yield* dropped(home);
          yield* removed(old);
        }
      }
      for (const { version } of yield* folders(home)) {
        if (!startable(status, version)) continue;
        yield* discarded(yield* folderOf(home, version));
        yield* discarded(yield* folderOf(home, version, true));
      }
    }).pipe(
      Effect.catchTag("PlatformError", (error) =>
        failWith(
          ExitCode.failure,
          `could not put back the files of an earlier update: ${error.message}`,
          "fix that, then run `usepico update` again",
        ),
      ),
    ),
  );

// Whether bin/ or app/ changed, and what the finished download holds.
interface Download {
  readonly version: string;
  readonly folder: string;
  readonly parts: ReadonlyArray<Part>;
}

const isPart = (name: string): name is Part =>
  name === "bin" || name === "release" || name === "app";

const downloadOf = (home: string) =>
  Effect.gen(function* () {
    const version = yield* completeDownload(home);
    if (version === undefined) return undefined;
    const folder = yield* folderOf(home, version);
    const parts = (yield* entries(folder)).flatMap((name) => (isPart(name) ? [name] : []));
    return { version, folder, parts } satisfies Download;
  });

const closeWindow = (message: string) =>
  failWith(ExitCode.failure, message, "close it, then run `usepico update` again");

// What the window rule says about app/: replace it, leave it, or refuse.
const appRule = (home: string, download: Download) =>
  Effect.gen(function* () {
    if (!download.parts.includes("app")) return "unchanged" as const;
    const fs = yield* FileSystem.FileSystem;
    const index = decodeIndex(yield* fs.readFile(`${download.folder}/${indexFile}`));
    const differing = differences(index, "app", yield* installedDir(home, "app"));
    if (!(yield* windowOpen(home))) return "replace" as const;
    if (onlyWindowCode(differing)) return "leave" as const;
    return yield* closeWindow(
      `pico's window is open and the new version changes its Electron or its loader (${differing.find((path) => !onlyWindowCode([path])) ?? ""})`,
    );
  });

// Takes the finished download into the home and restarts pico onto it. The new programs come before the stage, so a
// home whose current or staged version is the new one already has its bin/ and app/.
export const apply = (target: Target) =>
  Effect.gen(function* () {
    const { home } = target;
    const fs = yield* FileSystem.FileSystem;
    const download = yield* downloadOf(home);
    if (download === undefined) return;
    const { version } = download;
    const before = yield* launcherStatus(target);
    const rule = yield* appRule(home, download);
    const partial = yield* folderOf(home, version, true);
    const old = yield* oldDir(home);
    const bin = yield* installedDir(home, "bin");
    const app = yield* installedDir(home, "app");
    yield* fs.rename(download.folder, partial);
    if (rule === "leave") {
      yield* removed(`${partial}/app`);
      yield* Console.log(
        "pico's window is open, so its app stays; the window gets the new code with the page",
      );
    }
    const names = yield* entries(`${partial}/bin`);
    if (names.length > 0) {
      yield* Console.log("replacing bin");
      yield* fs.makeDirectory(bin, { recursive: true });
      yield* fs.makeDirectory(`${old}/bin`, { recursive: true });
      if (process.platform !== "win32")
        for (const name of names)
          if (yield* exists(`${bin}/${name}`)) {
            yield* fs.copyFile(`${bin}/${name}`, `${old}/bin/${name}.copy`);
            yield* fs.rename(`${old}/bin/${name}.copy`, `${old}/bin/${name}`);
          }
      for (const name of names)
        yield* put(`${partial}/bin/${name}`, `${bin}/${name}`, `${old}/bin/${name}`);
    }
    if (rule === "replace") {
      yield* Console.log("replacing app");
      yield* fs.makeDirectory(old, { recursive: true });
      if (yield* exists(app)) {
        yield* fs.rename(app, `${old}/app`);
        if (yield* windowOpen(home)) {
          yield* fs.rename(`${old}/app`, app);
          return yield* closeWindow("pico's window was opened while the update ran");
        }
      }
      yield* fs.rename(`${partial}/app`, app);
    }
    const status = yield* launcherStatus(target);
    if (!startable(status, version))
      yield* staged(
        target,
        (yield* exists(`${partial}/release`))
          ? `${partial}/release`
          : yield* versionDir(home, version),
      );
    const finish = Effect.andThen(removed(old), removed(partial));
    if (before.launcher === null) {
      yield* Console.log(
        `pico is not running for ${home}; the next \`usepico start\` runs ${version}`,
      );
      return yield* finish;
    }
    yield* stopThenStart(target).pipe(
      Effect.andThen(confirmRunning(target, version)),
      Effect.catchTag("ExitWith", (failure) =>
        Effect.gen(function* () {
          const after = yield* launcherStatus(target);
          if (!startable(after, version)) yield* wayBack(target, names.length > 0);
          yield* finish;
          return yield* failure;
        }),
      ),
    );
    yield* finish;
    yield* Console.log(
      `pico updated to ${version} (from ${before.running ?? before.current ?? "none"})`,
    );
  }).pipe(
    Effect.catchTag("PlatformError", (error) =>
      failWith(
        ExitCode.failure,
        `could not replace the files of pico: ${error.message}`,
        "run `usepico update` again, which puts back what was moved",
      ),
    ),
  );

// The new version does not run: the old programs go back, and pico starts again with the old launcher when the
// launcher was replaced.
const wayBack = (target: Target, launcherReplaced: boolean) =>
  Effect.gen(function* () {
    if (launcherReplaced) yield* Effect.ignore(stop(target));
    yield* restored(target.home);
    if (launcherReplaced) yield* Effect.ignore(start(target));
  });
