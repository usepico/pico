import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { ExitCode } from "@usepico/daemon/exit-code";
import { type DependencyFolder, dependencyFolders } from "@usepico/daemon/user-plugins";
import { ExitWith } from "../lifecycle/target.ts";

const text = <E>(stream: Stream.Stream<Uint8Array, E>) =>
  Stream.mkString(Stream.decodeText(stream));

const indented = (output: string) =>
  output
    .trim()
    .split("\n")
    .map((line) => `  ${line}`);

// Bun's own cache is below the home, as pico keeps Bun's other caches there, unless the user's
// environment names one.
const installed = (home: string, { folder, dir }: DependencyFolder) =>
  Effect.scoped(
    Effect.gen(function* () {
      const child = yield* ChildProcessSpawner.ChildProcessSpawner.use((spawner) =>
        spawner.spawn(
          ChildProcess.make(process.execPath, ["install"], {
            cwd: dir,
            stdin: "ignore",
            extendEnv: true,
            env: {
              BUN_INSTALL_CACHE_DIR: Bun.env.BUN_INSTALL_CACHE_DIR ?? `${home}/cache/bun-install`,
            },
          }),
        ),
      );
      const [out, err, code] = yield* Effect.all(
        [text(child.stdout), text(child.stderr), child.exitCode],
        { concurrency: "unbounded" },
      );
      return { code: Number(code), output: `${err}\n${out}` };
    }),
  ).pipe(
    Effect.catchTag("PlatformError", (error) =>
      Effect.succeed({ code: 1, output: `could not run ${process.execPath}: ${error.message}` }),
    ),
    Effect.flatMap(({ code, output }) =>
      code === 0
        ? Effect.as(Console.log(`${folder}: installed`), true)
        : Effect.as(
            Console.error(
              [`${folder}: bun install exited with code ${code}`, ...indented(output)].join("\n"),
            ),
            false,
          ),
    ),
  );

export const install = (home: string) =>
  Effect.gen(function* () {
    const folders = yield* dependencyFolders(home).pipe(
      Effect.catchTag("PlatformError", (error) =>
        Effect.andThen(
          Console.error(`pico: user/plugins: ${error.message}`),
          Effect.fail(new ExitWith({ code: ExitCode.failure })),
        ),
      ),
    );
    let failed = 0;
    let done = 0;
    for (const folder of folders) {
      if (Result.isFailure(folder.lists)) {
        yield* Console.error(`${folder.folder}: ${folder.lists.failure}`);
        failed += 1;
      } else if (folder.lists.success) {
        if (yield* installed(home, folder)) done += 1;
        else failed += 1;
      }
    }
    if (done > 0)
      yield* Console.log(
        "pico keeps running as it is; `pico restart` loads the installed packages.",
      );
    else if (failed === 0)
      yield* Console.log("nothing to install: no plugin in user/plugins/ lists a dependency");
    if (failed > 0) return yield* new ExitWith({ code: ExitCode.failure });
  });
