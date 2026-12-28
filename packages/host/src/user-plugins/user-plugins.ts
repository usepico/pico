import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Result from "effect/Result";
import type { PagePlugin } from "@usepico/page-build";
import type { OwnPlugin } from "../own-plugins.ts";
import type { PicoToml } from "../pico-toml/pico-toml.ts";
import { type Off, problem, switchedOff } from "../plan.ts";
import { typeProblems } from "./type-check.ts";
import { type UserFolder, type UserPlugin, userPluginsDir } from "./user-folders.ts";

// An editor finds this file above each plugin's own files, and checks them as the start does.
export const writeEditorTsconfig = (home: string, release: string) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) =>
    fs.writeFileString(
      `${home}/${userPluginsDir}/tsconfig.json`,
      `// pico writes this file each time it starts.\n${JSON.stringify({ extends: `${release}/tsconfig.json` }, null, 2)}\n`,
    ),
  ).pipe(Effect.ignore({ log: true }));

export interface CheckedPlugin {
  readonly package: string;
  readonly plugin: Result.Result<UserPlugin, Off>;
}

// The plugins in user/plugins/, each with why it is off when it may not load.
export const checkedPlugins = (options: {
  readonly typeCheckDir: string;
  readonly release: string;
  readonly folders: ReadonlyArray<UserFolder>;
  readonly ownPackages: ReadonlySet<string>;
  readonly toml: PicoToml;
}) =>
  Effect.gen(function* () {
    const { folders, ownPackages, toml } = options;
    const refused = ({ folder, package: pkg }: UserFolder): Off | undefined => {
      if (ownPackages.has(pkg))
        return problem(
          `${folder} is not loaded: the package name ${pkg} is already in use by pico's own plugin`,
        );
      const others = folders
        .filter((other) => other.package === pkg && other.folder !== folder)
        .map((other) => other.folder);
      return (
        switchedOff(toml.plugins.get(pkg) ?? {}) ??
        (others.length === 0
          ? undefined
          : problem(
              `${folder} is not loaded: the package name ${pkg} is also in ${others.join(" and ")}`,
            ))
      );
    };
    const usable = folders.map((entry) => {
      const { folder, package: pkg } = entry;
      const off = refused(entry);
      const plugin: Result.Result<UserPlugin, Off> =
        off === undefined ? Result.mapError(entry.plugin, problem) : Result.fail(off);
      return { folder, package: pkg, plugin };
    });
    const checks = usable.flatMap(({ folder, plugin }) =>
      Result.isSuccess(plugin) ? [{ folder, plugin: plugin.success }] : [],
    );
    const problems =
      checks.length === 0
        ? new Map<string, string>()
        : yield* typeProblems(options.typeCheckDir, options.release, checks);
    return usable.map(({ folder, package: pkg, plugin }): CheckedPlugin => {
      const found = problems.get(folder);
      return {
        package: pkg,
        plugin: found === undefined ? plugin : Result.fail(problem(found)),
      };
    });
  });

const pageHalf = (
  from: PagePlugin["from"],
  pkg: string,
  { dir, ui }: { readonly dir: string; readonly ui: string | undefined },
): ReadonlyArray<PagePlugin> => (ui === undefined ? [] : [{ package: pkg, from, dir, ui }]);

export const pagePlugins = (
  own: ReadonlyArray<OwnPlugin>,
  user: ReadonlyArray<CheckedPlugin>,
): ReadonlyArray<PagePlugin> => [
  ...own.flatMap((plugin) =>
    plugin.off === undefined ? pageHalf("pico", plugin.package, plugin) : [],
  ),
  ...user.flatMap(({ package: pkg, plugin }) =>
    Result.isSuccess(plugin) ? pageHalf("user", pkg, plugin.success) : [],
  ),
];

export const withPageFailures = (
  user: ReadonlyArray<CheckedPlugin>,
  failed: ReadonlyArray<{ readonly package: string; readonly reason: string }>,
): ReadonlyArray<CheckedPlugin> => {
  const reasons = new Map(failed.map(({ package: pkg, reason }) => [pkg, reason]));
  return user.map(({ package: pkg, plugin }) => {
    const reason = reasons.get(pkg);
    return { package: pkg, plugin: reason === undefined ? plugin : Result.fail(problem(reason)) };
  });
};

export const unchecked = (
  folders: ReadonlyArray<UserFolder>,
  toml: PicoToml,
  reason: string,
): ReadonlyArray<CheckedPlugin> =>
  folders.map(({ package: pkg }) => ({
    package: pkg,
    plugin: Result.fail(switchedOff(toml.plugins.get(pkg) ?? {}) ?? problem(reason)),
  }));
