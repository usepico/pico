import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Result from "effect/Result";
import type { Loading } from "../load-plugins.ts";
import type { PicoToml } from "../pico-toml.ts";
import { type Off, problem, switchedOff } from "../plan.ts";
import { imported } from "../plugin-module.ts";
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

// Checks the plugins in user/plugins/ that may load, and answers how to load each one.
export const userPlugins = (options: {
  readonly home: string;
  readonly release: string;
  readonly folders: ReadonlyArray<UserFolder>;
  readonly ownPackages: ReadonlySet<string>;
  readonly installed: ReadonlyMap<string, string>;
  readonly toml: PicoToml;
}) =>
  Effect.gen(function* () {
    const { folders, installed, ownPackages, toml } = options;
    const refused = ({ folder, package: pkg }: UserFolder): Off | undefined => {
      if (ownPackages.has(pkg))
        return problem(
          `${folder} is not loaded: the package name ${pkg} is already in use by pico's own plugin`,
        );
      const version = installed.get(pkg);
      const others = [
        ...folders.filter((other) => other.package === pkg && other.folder !== folder),
        ...(version === undefined ? [] : [{ folder: `plugins/${pkg}/${version}` }]),
      ].map((other) => other.folder);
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
        : yield* typeProblems(options.home, options.release, checks);
    return usable.map(({ folder, package: pkg, plugin }): Loading => {
      const found = problems.get(folder);
      return {
        package: pkg,
        definition: Result.isFailure(plugin)
          ? Effect.fail(plugin.failure)
          : found !== undefined
            ? Effect.fail(problem(found))
            : Effect.mapError(imported(plugin.success.main), problem),
      };
    });
  });
