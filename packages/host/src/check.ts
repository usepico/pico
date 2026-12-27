import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Result from "effect/Result";
import { checkedPage } from "@usepico/page-build";
import { userDir } from "./home.ts";
import { ownPlugins } from "./own-plugins.ts";
import { readPicoToml } from "./pico-toml.ts";
import { checkedPlugins, pagePlugins } from "./user-plugins/user-plugins.ts";
import { userFolders } from "./user-plugins/user-folders.ts";

export interface PluginsChecked {
  // The plugins that pico.toml leaves on and whose type check passed.
  readonly typed: number;
  // Those of them with a page half that the page build took in.
  readonly paged: number;
  // The plugins a start would turn off for a problem, each with the reason it prints.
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
const runDir = (home: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const parent = `${home}/cache/check`;
    const dir = `${parent}/${process.pid}`;
    yield* fs.makeDirectory(parent, { recursive: true });
    for (const name of yield* fs.readDirectory(parent)) {
      const pid = Number(name);
      if (pid === process.pid || !Number.isInteger(pid) || !isAlive(pid))
        yield* fs.remove(`${parent}/${name}`, { recursive: true, force: true });
    }
    const emptied = Effect.ignore(fs.remove(dir, { recursive: true, force: true }), { log: true });
    yield* Effect.acquireRelease(fs.makeDirectory(dir), () => emptied);
    return yield* fs.realPath(dir);
  });

// What a start of the home would find wrong with the plugins in its user/plugins/, without starting,
// stopping or changing anything that a running pico uses. No plugin's code runs.
export const checkUserPlugins = (options: {
  readonly home: string;
  readonly release: string;
  readonly version: string;
  // The packages of the plugins that the daemon brings itself.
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
    const failed = new Map(built.failed.map(({ package: pkg, reason }) => [pkg, reason]));
    const off = user.flatMap(({ package: pkg, plugin }) => {
      const reason = failed.get(pkg);
      if (reason !== undefined) return [{ package: pkg, reason }];
      return Result.isFailure(plugin) && plugin.failure.problem
        ? [{ package: pkg, reason: plugin.failure.reason }]
        : [];
    });
    const passed = user.filter(
      ({ package: pkg, plugin }) => Result.isSuccess(plugin) && !failed.has(pkg),
    );
    return {
      typed: passed.length,
      paged: passed.filter(
        ({ plugin }) => Result.isSuccess(plugin) && plugin.success.ui !== undefined,
      ).length,
      off,
    } satisfies PluginsChecked;
  }).pipe(Effect.scoped);
