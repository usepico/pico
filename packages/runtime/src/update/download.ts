import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schedule from "effect/Schedule";
import {
  type Index,
  ReleaseBlobError,
  decodeIndex,
  differences,
  rebuild,
} from "@usepico/release-blob";
import { ExitCode, failWith, type Target } from "../lifecycle/target.ts";
import { Broken, attempt, attemptPromise, removal } from "./broken.ts";
import {
  FetchFailed,
  assetUrl,
  causeText,
  readIndexBytes,
  readRange,
  type Source,
  versionPattern,
} from "./source.ts";

export type Part = "bin" | "release" | "app";

export const indexFile = "index.json.gz";

// <home>/cache/update holds the download of one version:
//   <version>          the index and every part that differs from the installed one, when the download is complete
//   <version>.partial  the same while it is built, or while an update takes its parts into the home
//   old                what an update moved aside, in bin/ and app/
export const updateDir = (home: string) =>
  Path.Path.useSync((path) => path.join(home, "cache", "update"));

// A rename that Windows refuses while a virus scanner or the search indexer holds a file it has just seen written is
// tried again for ten seconds, as install.ps1 and pico-launcher's stage do. Other systems try once.
export const renamed = (from: string, to: string) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.rename(from, to)).pipe(
    Effect.retry({
      schedule: Schedule.spaced("500 millis"),
      times: process.platform === "win32" ? 19 : 0,
      while: (error) => error.reason._tag === "Busy" || error.reason._tag === "PermissionDenied",
    }),
  );

export const folderOf = (home: string, version: string, partial = false) =>
  Path.Path.useSync((path) =>
    path.join(home, "cache", "update", partial ? `${version}.partial` : version),
  );

export const oldDir = (home: string) =>
  Path.Path.useSync((path) => path.join(home, "cache", "update", "old"));

export const installedDir = (home: string, part: Exclude<Part, "release">) =>
  Path.Path.useSync((path) => path.join(home, part));

export const versionDir = (home: string, version: string) =>
  Path.Path.useSync((path) => path.join(home, "versions", version));

// The versions that have a folder in cache/update, finished or not.
export const folders = (home: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const names = yield* fs
      .readDirectory(yield* updateDir(home))
      .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
    const found = names.map((name) => ({
      version: name.endsWith(".partial") ? name.slice(0, -".partial".length) : name,
      partial: name.endsWith(".partial"),
    }));
    return found.filter(({ version }) => versionPattern.test(version));
  });

// Whether an error, or what it wraps, says the disk is full. An Effect PlatformError keeps the system's error as the
// cause of its reason.
const noSpace = (error: unknown, depth = 0): boolean => {
  if (typeof error !== "object" || error === null || depth > 3) return false;
  if ("code" in error && error.code === "ENOSPC") return true;
  if ("message" in error && /ENOSPC|no space left/iu.test(String(error.message))) return true;
  return ["reason", "cause"].some(
    (key) => key in error && noSpace(Reflect.get(error, key), depth + 1),
  );
};

const written = (error: unknown, home: string) => {
  const message = causeText(error);
  return noSpace(error)
    ? failWith(
        ExitCode.failure,
        `the disk is full: ${message}`,
        `free some space, then run \`usepico update\` again; what was finished in ${home}/cache/update is kept`,
      )
    : failWith(
        ExitCode.failure,
        `could not write ${home}/cache/update: ${message}`,
        "make it writable, then run `usepico update` again",
      );
};

const failed = (raised: unknown, version: string, home: string) => {
  const error = raised instanceof Broken ? raised.cause : raised;
  if (error instanceof FetchFailed)
    return failWith(
      ExitCode.failure,
      `could not download ${version}: ${error.message}`,
      "check the network and run `usepico update` again; what was finished is kept",
    );
  if (error instanceof ReleaseBlobError && !noSpace(error))
    return failWith(
      ExitCode.failure,
      `could not download ${version}: ${error.message}`,
      "run `usepico update` again; if it fails the same way, the published release is damaged",
    );
  return written(error, home);
};

const size = (bytes: number) =>
  bytes < 1024 * 1024
    ? `${Math.max(1, Math.ceil(bytes / 1024))} KB`
    : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

interface Counter {
  bytes: number;
  requests: number;
}

// On a terminal the running count redraws one line. Through a pipe nothing is printed until a part is done.
const redraw = (counter: Counter, part: Part) => {
  if (process.stdout.isTTY)
    process.stdout.write(`\rdownloading ${part}: ${size(counter.bytes)}\x1b[K`);
};

const untilDone = () => {
  if (process.stdout.isTTY) process.stdout.write("\r\x1b[K");
};

const needed = (home: string, version: string, index: Index) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const bin = yield* installedDir(home, "bin");
    const app = yield* installedDir(home, "app");
    const parts: Part[] = [];
    if (differences(index, "bin", bin).length > 0) parts.push("bin");
    if (!(yield* fs.exists(yield* versionDir(home, version)))) parts.push("release");
    if (differences(index, "app", app).length > 0) parts.push("app");
    return parts;
  });

// Makes <home>/cache/update/<version> hold what this home lacks of `version`, fetching only the changed files.
// Every part is built in its own folder and kept when a later one fails, so a second run fetches only what is left. The
// folder gets its name last, so that a folder named <version> is a complete download.
export const download = (
  target: Target,
  source: Source,
  version: string,
  installed: string | undefined,
) =>
  Effect.gen(function* () {
    const { home } = target;
    const fs = yield* FileSystem.FileSystem;
    const finished = yield* folderOf(home, version);
    const partial = yield* folderOf(home, version, true);
    const dir = yield* updateDir(home);
    if (yield* fs.exists(finished)) {
      yield* Console.log(`pico ${version} is already downloaded`);
      return;
    }
    yield* Console.log(`downloading pico ${version}`);
    yield* fs.makeDirectory(dir, { recursive: true });
    for (const name of yield* fs.readDirectory(dir)) {
      if (name === "old" || name === `${version}.partial`) continue;
      yield* removal(`${dir}/${name}`);
    }
    const counter: Counter = { bytes: 0, requests: 0 };
    yield* fs.makeDirectory(partial, { recursive: true });
    const indexPath = `${partial}/${indexFile}`;
    // Only an index that decodes stays on disk, so that one damaged answer cannot make every later run fail.
    const kept = yield* fs.readFile(indexPath).pipe(
      Effect.flatMap((bytes) => attempt(() => decodeIndex(bytes))),
      Effect.option,
    );
    const index = Option.isSome(kept)
      ? kept.value
      : yield* Effect.gen(function* () {
          const bytes = yield* readIndexBytes(source, version);
          counter.bytes += bytes.length;
          counter.requests++;
          const decoded = yield* attempt(() => decodeIndex(bytes));
          yield* fs.writeFile(`${indexPath}.tmp`, bytes);
          yield* renamed(`${indexPath}.tmp`, indexPath);
          return decoded;
        }).pipe(Effect.catchTag("Broken", (error) => failed(error, version, home)));
    const onBytes = (count: number) => {
      counter.bytes += count;
    };
    const readBlob = yield* readRange(assetUrl(source, version, "blob"), onBytes);
    const parts = yield* needed(home, version, index);
    for (const part of ["bin", "release", "app"] as const) {
      if (!parts.includes(part)) {
        yield* Console.log(`${part} is unchanged`);
        continue;
      }
      const into = `${partial}/${part}`;
      if (yield* fs.exists(into)) {
        yield* Console.log(`${part} was downloaded before`);
        continue;
      }
      const from =
        part === "release"
          ? installed === undefined
            ? undefined
            : yield* versionDir(home, installed)
          : yield* installedDir(home, part);
      const before = counter.bytes;
      const rebuilt = yield* Effect.scoped(
        Effect.gen(function* () {
          if (process.stdout.isTTY)
            yield* Effect.forkScoped(
              Effect.forever(
                Effect.andThen(
                  Effect.sync(() => redraw(counter, part)),
                  Effect.sleep("100 millis"),
                ),
              ),
            );
          return yield* attemptPromise(() =>
            rebuild({
              index,
              readBlob: async (offset, length) => {
                counter.requests++;
                return readBlob(offset, length);
              },
              parts: [{ prefix: part, into, ...(from === undefined ? {} : { installed: from }) }],
            }),
          );
        }),
      ).pipe(
        Effect.ensuring(Effect.sync(untilDone)),
        Effect.catch((error) => failed(error, version, home)),
      );
      yield* Console.log(
        `downloaded ${part}: ${size(counter.bytes - before)}, ${rebuilt.fetched} files new and ${rebuilt.reused} kept from the installed one`,
      );
    }
    yield* renamed(partial, finished);
    yield* Console.log(
      `downloaded pico ${version}: ${size(counter.bytes)} in ${counter.requests} requests`,
    );
  }).pipe(Effect.catchTag("PlatformError", (error) => failed(error, version, target.home)));
