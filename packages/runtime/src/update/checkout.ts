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
import { loadsInstalled } from "@usepico/daemon/loaded-plugins";
import { ran } from "../lifecycle/launcher.ts";
import { ExitCode, failWith } from "../lifecycle/target.ts";

export interface Built {
  readonly file: string;
  readonly version: string;
  readonly pluginsLoaded: boolean;
}

const buildScript = "scripts/build-runtime.ts";
const pluginsScript = "scripts/install-plugins.ts";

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

// A killed build's directory whose pid another process took is removed once it is this old.
const leftoverAge = Duration.hours(6);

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
        const info = yield* fs.stat(dir).pipe(Effect.option);
        if (Option.isNone(info)) continue;
        const old = Option.exists(info.value.mtime, (time) => time.getTime() < oldest);
        if (old || !alive(Number(name))) yield* fs.remove(dir, { recursive: true, force: true });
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

// pico-launcher's stage gives its own version check as long.
const versionTimeout = Duration.seconds(30);

const versionOf = (file: string, home: string) =>
  Effect.gen(function* () {
    const check = `${file} --home ${home} version`;
    const run = yield* ran(
      ChildProcess.make(file, ["--home", home, "version"], {
        stdin: "ignore",
        killSignal: "SIGKILL",
      }),
    ).pipe(Effect.timeoutOption(versionTimeout));
    if (Option.isNone(run))
      return yield* failWith(
        ExitCode.failure,
        `the build failed its check: ${check} printed no version within ${Duration.toSeconds(versionTimeout)}s; killed it`,
      );
    if (run.value.code !== 0)
      return yield* failWith(
        ExitCode.failure,
        `the build failed its check: ${check} exited with code ${run.value.code}`,
        ...(run.value.stderr === "" ? [] : [run.value.stderr.trimEnd()]),
      );
    return run.value.stdout.trim();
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
    const version = yield* versionOf(file, home);
    yield* step(
      "bun",
      [pluginsScript, "--home", home],
      checkout,
      "could not install the checkout's plugins",
    );
    const pluginsLoaded = yield* loadsInstalled(home).pipe(
      Effect.catchTag("PlatformError", (error) => failWith(ExitCode.failure, error.message)),
    );
    return { file, version, pluginsLoaded } satisfies Built;
  });
// throwaway
