import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as ChildProcess from "effect/process/ChildProcess";
import { decodeIndex, differences } from "@usepico/release-blob";
import { type LauncherStatus, launcherStatus, ran } from "../lifecycle/launcher.ts";
import { stopThenStart } from "../lifecycle/restart.ts";
import { stop } from "../lifecycle/stop.ts";
import { start } from "../lifecycle/start.ts";
import { ExitCode, failWith, type Target } from "../lifecycle/target.ts";
import {
  folderOf,
  folders,
  indexFile,
  installedDir,
  oldDir,
  type Part,
  renamed,
  updateDir,
  versionDir,
} from "./download.ts";
import { removal } from "./broken.ts";
import { confirmRunning } from "./ran.ts";
import { refuseBadConfig } from "../lifecycle/config.ts";
import { alreadyAt, staged } from "./stage.ts";
import { onlyWindowCode, windowOpen } from "./window.ts";

// Whether `version` runs, is staged, or is the current one: the launcher starts it, or falls back to it.
export const startable = (status: LauncherStatus, version: string) =>
  [status.running, status.staged?.version, status.current].includes(version);

const removed = (path: string) => Effect.ignore(removal(path));

// A `pico-launcher stage` that an earlier, killed update started may still move the release out of the folder, and a
// removal in place would delete what that release holds on its way. A rename takes the folder out of its way first.
const discarded = (path: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    yield* removed(`${path}.removing`);
    yield* renamed(path, `${path}.removing`);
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
    if (process.platform === "win32" && (yield* exists(to))) yield* renamed(to, aside);
    yield* renamed(from, to);
  });

// Puts back what an update moved aside. With `into`, the new bin/ and app/ that this replaces go into that download
// folder first, so that it stays complete. Each step is one rename, and what the old files need is read from what is on
// disk, so an interruption at any point leaves the next call to finish it. A window that is open keeps the app/ it
// runs: a complete new app/ stays where it is, since the next update compares app/ by content anyway.
const restored = (home: string, into?: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const old = yield* oldDir(home);
    const bin = yield* installedDir(home, "bin");
    for (const name of yield* entries(`${old}/bin`)) {
      if (name.endsWith(".replaced") || name.endsWith(".copy")) continue;
      if (
        into !== undefined &&
        (yield* exists(`${bin}/${name}`)) &&
        !(yield* exists(`${into}/bin/${name}`))
      )
        yield* Effect.ignore(
          Effect.gen(function* () {
            yield* fs.makeDirectory(`${into}/bin`, { recursive: true });
            yield* fs.copyFile(`${bin}/${name}`, `${into}/bin/${name}.copy`);
            yield* renamed(`${into}/bin/${name}.copy`, `${into}/bin/${name}`);
          }).pipe(Effect.onError(() => removed(`${into}/bin/${name}.copy`))),
        );
      yield* put(`${old}/bin/${name}`, `${bin}/${name}`, `${old}/bin/${name}.replaced`);
    }
    const app = yield* installedDir(home, "app");
    if (yield* exists(`${old}/app`)) {
      if (yield* exists(app)) {
        if (yield* windowOpen(home)) return;
        if (into === undefined) yield* fs.remove(app, { recursive: true, force: true });
        else yield* renamed(app, `${into}/app`);
      }
      yield* renamed(`${old}/app`, app);
    }
  });

const dropped = (home: string) =>
  Effect.gen(function* () {
    for (const { version } of yield* folders(home)) {
      yield* discarded(yield* folderOf(home, version));
      yield* discarded(yield* folderOf(home, version, true));
    }
  });

// What nobody owns any more: a folder that a kill left half removed, and cache/update itself once it is empty.
const tidied = (home: string) =>
  Effect.gen(function* () {
    const dir = yield* updateDir(home);
    for (const name of yield* entries(dir))
      if (name.endsWith(".removing")) yield* removed(`${dir}/${name}`);
    if ((yield* entries(dir)).length === 0) yield* removed(dir);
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
      yield* tidied(home);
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
  readonly folder: string;
  readonly parts: ReadonlyArray<Part>;
}

const isPart = (name: string): name is Part =>
  name === "bin" || name === "release" || name === "app";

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

// The target whose launcher is the one this update replaced, which is the one to ask when the new launcher is what
// fails. A launcher outside the home's bin/ was not replaced.
const previous = (target: Target) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const real = (file: string) => fs.realPath(file).pipe(Effect.orElseSucceed(() => file));
    const bin = yield* installedDir(target.home, "bin");
    if ((yield* real(path.dirname(target.launcher))) !== (yield* real(bin))) return target;
    const aside = path.join(yield* oldDir(target.home), "bin", path.basename(target.launcher));
    return (yield* exists(aside)) ? { ...target, launcher: aside } : target;
  });

// A launcher that cannot even report a status would leave nobody a way to start or update pico, so the download's own
// launcher is asked before anything in the home changes. `status` only reads.
const launcherWorks = (target: Target, version: string, download: Download) =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const name = (yield* entries(`${download.folder}/bin`)).find(
      (file) => path.parse(file).name === "pico-launcher",
    );
    if (name === undefined) return;
    const run = yield* ran(
      ChildProcess.make(`${download.folder}/bin/${name}`, ["status", "--home", target.home], {
        stdin: "ignore",
      }),
    );
    if (run.code !== 0)
      return yield* failWith(
        ExitCode.failure,
        `the pico-launcher of ${version} does not work: \`status\` exited with code ${run.code}${
          run.stderr === "" ? "" : `: ${run.stderr.trim()}`
        }`,
        "pico was not updated and keeps running; the published release may be damaged",
      );
  });

// Takes the finished download into the home and stages it: the new programs come before the stage, so a home whose
// current or staged version is the new one already has its bin/ and app/. Any failure before the stage puts the programs
// back and the download whole again, and pico has not been touched.
const installed = (target: Target, version: string, download: Download) =>
  Effect.gen(function* () {
    const { home } = target;
    const fs = yield* FileSystem.FileSystem;
    const rule = yield* appRule(home, download);
    yield* launcherWorks(target, version, download);
    const partial = yield* folderOf(home, version, true);
    const old = yield* oldDir(home);
    const bin = yield* installedDir(home, "bin");
    const app = yield* installedDir(home, "app");
    yield* renamed(download.folder, partial);
    const names = yield* entries(`${partial}/bin`);
    const wanted = [
      ...names.map((name) => `${partial}/bin/${name}`),
      ...(download.parts.includes("release") ? [`${partial}/release`] : []),
      ...(rule === "replace" ? [`${partial}/app`] : []),
    ];
    const rollback = Effect.uninterruptible(
      Effect.gen(function* () {
        const status = yield* launcherStatus(yield* previous(target)).pipe(Effect.option);
        if (Option.isSome(status) && startable(status.value, version)) return;
        yield* restored(home, partial);
        const whole = yield* Effect.forEach(wanted, exists);
        if (whole.every(Boolean)) yield* renamed(partial, download.folder);
        else yield* removed(partial);
        yield* removed(old);
        yield* tidied(home);
      }).pipe(Effect.ignore),
    );
    yield* Effect.gen(function* () {
      if (rule === "leave") {
        yield* removed(`${partial}/app`);
        yield* Console.log(
          "pico's window is open, so its app stays; the window gets the new code with the page",
        );
      }
      if (names.length > 0) {
        yield* Console.log("replacing bin");
        yield* fs.makeDirectory(bin, { recursive: true });
        yield* fs.makeDirectory(`${old}/bin`, { recursive: true });
        if (process.platform !== "win32")
          for (const name of names)
            if (yield* exists(`${bin}/${name}`)) {
              yield* fs.copyFile(`${bin}/${name}`, `${old}/bin/${name}.copy`);
              yield* renamed(`${old}/bin/${name}.copy`, `${old}/bin/${name}`);
            }
        for (const name of names)
          yield* put(`${partial}/bin/${name}`, `${bin}/${name}`, `${old}/bin/${name}`);
      }
      if (rule === "replace") {
        yield* Console.log("replacing app");
        yield* fs.makeDirectory(old, { recursive: true });
        if (yield* exists(app)) {
          yield* renamed(app, `${old}/app`);
          if (yield* windowOpen(home))
            return yield* closeWindow("pico's window was opened while the update ran");
        }
        yield* renamed(`${partial}/app`, app);
      }
      const status = yield* launcherStatus(target);
      if (!startable(status, version))
        yield* staged(
          target,
          (yield* exists(`${partial}/release`))
            ? `${partial}/release`
            : yield* versionDir(home, version),
        );
    }).pipe(Effect.onError(() => rollback));
    return names.length > 0;
  });

// The part of `usepico update` that changes the home, for the version the command checked, under the update lock. It
// finds what it needs on disk: a download of that version, or a home whose current or staged version it already is.
export const apply = (target: Target, version: string) =>
  Effect.gen(function* () {
    const { home } = target;
    const before = yield* launcherStatus(target);
    const already = alreadyAt(version, before);
    if (already !== undefined) return yield* Console.log(already);
    const folder = yield* folderOf(home, version);
    const downloaded = yield* exists(folder);
    if (!downloaded && !startable(before, version))
      return yield* failWith(
        ExitCode.failure,
        `the download of ${version} is gone: another update of ${home} took it`,
        "run `usepico update` again",
      );
    const parts = downloaded
      ? (yield* entries(folder)).flatMap((name) => (isPart(name) ? [name] : []))
      : [];
    if (before.launcher !== null)
      yield* refuseBadConfig(target, {
        verb: "updated",
        staged: (yield* exists(`${folder}/release`))
          ? `${folder}/release`
          : yield* versionDir(home, version),
      });
    const launcherReplaced = downloaded
      ? yield* installed(target, version, { folder, parts })
      : false;
    const partial = yield* folderOf(home, version, true);
    const old = yield* oldDir(home);
    const finish = Effect.andThen(Effect.andThen(removed(old), removed(partial)), tidied(home));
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
          const aside = yield* previous(target);
          const after = yield* launcherStatus(aside);
          // A launcher that supervises nothing, or that cannot report a status, cannot roll a version back, so a replaced
          // launcher like that goes back too, even when the new version is staged.
          const launcherFails =
            launcherReplaced &&
            (after.launcher === null ||
              Option.isNone(yield* Effect.option(launcherStatus(target))));
          if (!startable(after, version) || launcherFails)
            yield* wayBack(target, aside, launcherReplaced);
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
// launcher was replaced. The old launcher stops what the new one started, since the new one may be what is broken.
const wayBack = (target: Target, old: Target, launcherReplaced: boolean) =>
  Effect.gen(function* () {
    if (launcherReplaced) yield* Effect.ignore(stop(old));
    yield* restored(target.home);
    if (launcherReplaced) yield* Effect.ignore(start(target));
  });
