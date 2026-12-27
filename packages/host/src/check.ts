import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Result from "effect/Result";
import { checkedPage } from "@usepico/page-build";
import { userDir } from "./home.ts";
import { ownPlugins } from "./own-plugins.ts";
import { readPicoToml } from "./pico-toml.ts";
import { checkedPlugins, pagePlugins, withPageFailures } from "./user-plugins/user-plugins.ts";
import { isNotFound, userFolders } from "./user-plugins/user-folders.ts";

export interface PluginsChecked {
  readonly typed: number;
  readonly paged: number;
  readonly off: ReadonlyArray<{ readonly package: string; readonly reason: string }>;
}

const isAlive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error instanceof Error && "code" in error && error.code === "EPERM";
  }
};

// <home>/cache/check/<pid> is the files of the check that process runs. A check that was killed leaves
// its directory, which the next check removes once the process it names is gone.
const removeLeftovers = (home: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const parent = `${home}/cache/check`;
    const names = yield* fs
      .readDirectory(parent)
      .pipe(Effect.catchIf(isNotFound, () => Effect.succeed([])));
    for (const name of names) {
      const pid = Number(name);
      if (!Number.isInteger(pid) || !isAlive(pid))
        yield* fs.remove(`${parent}/${name}`, { recursive: true, force: true });
    }
  });

const runDir = (home: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const dir = `${home}/cache/check/${process.pid}`;
    const emptied = Effect.ignore(fs.remove(dir, { recursive: true, force: true }), { log: true });
    yield* Effect.acquireRelease(fs.makeDirectory(dir, { recursive: true }), () => emptied);
    return yield* fs.realPath(dir);
  });

export const checkUserPlugins = (options: {
  readonly home: string;
  readonly release: string;
  readonly version: string;
  readonly builtin: ReadonlyArray<string>;
}) =>
  Effect.gen(function* () {
    const { home, release, version } = options;
    const toml = yield* readPicoToml(`${userDir(home)}/pico.toml`);
    const ownInRelease = yield* ownPlugins(release, toml);
    const ownPackages = new Set([
      ...options.builtin,
      ...ownInRelease.map(({ package: pkg }) => pkg),
    ]);
    yield* removeLeftovers(home);
    const folders = (yield* userFolders(home)) ?? [];
    if (folders.length === 0) return { typed: 0, paged: 0, off: [] } satisfies PluginsChecked;
    const dir = yield* runDir(home);
    const user = yield* checkedPlugins({
      typeCheckDir: `${dir}/type-check`,
      release,
      folders,
      ownPackages,
      toml,
    });
    const pages = pagePlugins(ownInRelease, user);
    const usersWithPage = pages.filter(({ from }) => from === "user");
    const built =
      usersWithPage.length === 0
        ? { failed: [] }
        : yield* checkedPage({ release, version, dir, plugins: pages });
    const checked = withPageFailures(user, built.failed);
    const passed = checked.flatMap(({ plugin }) =>
      Result.isSuccess(plugin) ? [plugin.success] : [],
    );
    return {
      typed: passed.length,
      paged: passed.filter(({ ui }) => ui !== undefined).length,
      off: checked.flatMap(({ package: pkg, plugin }) =>
        Result.isFailure(plugin) && plugin.failure.problem
          ? [{ package: pkg, reason: plugin.failure.reason }]
          : [],
      ),
    } satisfies PluginsChecked;
  }).pipe(Effect.scoped);
