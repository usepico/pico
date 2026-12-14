import * as Clock from "effect/Clock";
import * as Console from "effect/Console";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Schema from "effect/Schema";
import { ran } from "../lifecycle/launcher.ts";
import { ExitCode, failWith } from "../lifecycle/target.ts";

export interface Built {
  readonly file: string;
  readonly version: string;
}

const buildScript = "scripts/build-runtime.ts";

const decodePackage = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Struct({ name: Schema.Literal("pico") })),
);

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return !(error instanceof Error && "code" in error && error.code === "ESRCH");
  }
};

// No build runs this long.
const leftoverAge = Duration.hours(6);

// Each build has a directory named by its pid. A directory whose process is gone, or that is older
// than any build runs because another process took its pid, is a killed build's; this build's own pid
// may name one too, which it reuses.
const buildDir = (home: string) =>
  Effect.acquireRelease(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const builds = path.join(home, "cache", "build");
      const own = path.join(builds, String(process.pid));
      const names = yield* fs.readDirectory(builds).pipe(Effect.orElseSucceed(() => []));
      const oldest = (yield* Clock.currentTimeMillis) - Duration.toMillis(leftoverAge);
      for (const name of names) {
        if (!/^\d+$/u.test(name)) continue;
        const dir = path.join(builds, name);
        const old = yield* fs.stat(dir).pipe(
          Effect.map((info) => Option.exists(info.mtime, (time) => time.getTime() < oldest)),
          Effect.orElseSucceed(() => false),
        );
        if (old || !alive(Number(name))) yield* fs.remove(dir, { recursive: true });
      }
      yield* fs.makeDirectory(own, { recursive: true });
      return own;
    }).pipe(Effect.catchTag("PlatformError", (error) => failWith(ExitCode.failure, error.message))),
    (dir) =>
      Effect.flatMap(FileSystem.FileSystem, (fs) => fs.remove(dir, { recursive: true })).pipe(
        Effect.ignore,
      ),
  );

const step = (command: string, args: ReadonlyArray<string>, cwd: string, failed: string) =>
  ChildProcessSpawner.ChildProcessSpawner.use((spawner) =>
    spawner.exitCode(
      ChildProcess.make(command, args, {
        cwd,
        env: { PICO_BUILD_PARENT: String(process.pid) },
        extendEnv: true,
        detached: false,
        stdin: "ignore",
        stdout: "inherit",
        stderr: "inherit",
      }),
    ),
  ).pipe(
    Effect.catchTag("PlatformError", (error) =>
      failWith(
        ExitCode.failure,
        `could not run ${command}, which update needs on PATH: ${error.message}`,
      ),
    ),
    Effect.flatMap((code) =>
      code === 0
        ? Effect.void
        : failWith(ExitCode.failure, `${failed} (${command} exited with code ${code})`),
    ),
  );

const checked = (checkout: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const isDirectory = yield* fs.stat(checkout).pipe(
      Effect.map((info) => info.type === "Directory"),
      Effect.orElseSucceed(() => false),
    );
    if (!isDirectory)
      return yield* failWith(
        ExitCode.failure,
        `${checkout} is not a directory; --checkout takes the root of a usepico/pico checkout`,
      );
    if (
      !(yield* fs.exists(path.join(checkout, buildScript)).pipe(Effect.orElseSucceed(() => false)))
    )
      return yield* failWith(
        ExitCode.failure,
        `${checkout} does not contain ${buildScript}; --checkout takes the root of a usepico/pico checkout`,
      );
    const isPico = yield* fs.readFileString(path.join(checkout, "package.json")).pipe(
      Effect.flatMap(decodePackage),
      Effect.as(true),
      Effect.orElseSucceed(() => false),
    );
    if (!isPico)
      return yield* failWith(
        ExitCode.failure,
        `${checkout} is not a usepico/pico checkout: its package.json does not name the package "pico"`,
      );
    const git = yield* ran(
      ChildProcess.make("git", ["rev-parse", "HEAD"], { cwd: checkout, stdin: "ignore" }),
    ).pipe(
      Effect.catchTag("ExitWith", () =>
        failWith(ExitCode.failure, "update needs git on PATH to read the checkout's commit"),
      ),
    );
    if (git.code !== 0)
      return yield* failWith(
        ExitCode.failure,
        `${checkout} is not a git checkout: ${git.stderr.trim()}`,
      );
  });

const versionOf = (file: string, home: string) =>
  Effect.gen(function* () {
    const run = yield* ran(
      ChildProcess.make(file, ["--home", home, "version"], { stdin: "ignore" }),
    );
    if (run.code !== 0)
      return yield* failWith(
        ExitCode.failure,
        `the build failed its check: ${file} --home ${home} version exited with code ${run.code}`,
        ...(run.stderr === "" ? [] : [run.stderr.trimEnd()]),
      );
    return run.stdout.trim();
  });

export const builtFrom = (checkout: string, home: string) =>
  Effect.gen(function* () {
    yield* checked(checkout);
    yield* Console.log(`building pico-runtime from ${checkout}`);
    yield* step(
      "bun",
      ["install", "--frozen-lockfile"],
      checkout,
      "could not install the checkout's dependencies",
    );
    const dir = yield* buildDir(home);
    const file = yield* Path.Path.useSync((path) =>
      path.join(dir, process.platform === "win32" ? "pico-runtime.exe" : "pico-runtime"),
    );
    yield* step("bun", [buildScript, "--outfile", file], checkout, "could not build pico-runtime");
    return { file, version: yield* versionOf(file, home) } satisfies Built;
  });
