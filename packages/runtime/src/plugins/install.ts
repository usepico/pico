import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { ExitCode } from "@usepico/daemon/exit-code";
import { type DependencyFolder, dependencyFolders } from "@usepico/daemon/user-plugins";
import { ExitWith } from "../lifecycle/target.ts";
import { exitsOnInterrupt } from "../interrupted.ts";

const installed = (home: string, { folder, dir }: DependencyFolder) =>
  Console.log(`${folder}:`).pipe(
    Effect.andThen(
      ChildProcessSpawner.ChildProcessSpawner.use((spawner) =>
        spawner.exitCode(
          ChildProcess.make(process.execPath, ["install"], {
            cwd: dir,
            stdin: "ignore",
            stdout: "inherit",
            stderr: "inherit",
            extendEnv: true,
            env: {
              BUN_INSTALL_CACHE_DIR: Bun.env.BUN_INSTALL_CACHE_DIR ?? `${home}/cache/bun-install`,
            },
          }),
        ),
      ),
    ),
    Effect.catchTag("PlatformError", (error) =>
      Effect.as(Console.error(`could not run ${process.execPath}: ${error.message}`), 1),
    ),
    Effect.map((code) => code === 0),
  );

export const install = (home: string) =>
  Effect.gen(function* () {
    const folders = yield* dependencyFolders(home).pipe(
      Effect.catchTag("PlatformError", (error) =>
        Effect.andThen(
          Console.error(`usepico: user/plugins: ${error.message}`),
          Effect.fail(new ExitWith({ code: ExitCode.failure })),
        ),
      ),
    );
    const failed: Array<string> = [];
    let done = 0;
    for (const folder of folders) {
      if (Result.isFailure(folder.lists)) {
        yield* Console.error(`${folder.folder}: ${folder.lists.failure}`);
        failed.push(folder.folder);
      } else if (folder.lists.success) {
        if (yield* installed(home, folder)) done += 1;
        else failed.push(folder.folder);
      }
    }
    if (done > 0)
      yield* Console.log(
        "pico keeps running as it is; run `usepico restart` to load the installed packages.",
      );
    else if (failed.length === 0)
      yield* Console.log("nothing to install: no plugin in user/plugins/ lists a dependency");
    if (failed.length > 0) {
      yield* Console.error(`usepico: bun install failed in ${failed.join(", ")}`);
      return yield* new ExitWith({ code: ExitCode.failure });
    }
  }).pipe(exitsOnInterrupt);
