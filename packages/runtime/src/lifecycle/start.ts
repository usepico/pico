import * as Clock from "effect/Clock";
import * as Console from "effect/Console";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import type * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { launcherStatus, type LauncherStatus, spawnBackground } from "./launcher.ts";
import { ExitCode, ExitWith, failWith, type Target } from "./target.ts";

// pico-launcher kills a daemon that prints no ready line within 90 seconds and starts another.
const logOf = (home: string) =>
  Path.Path.useSync((path) => path.join(home, "logs", "launcher.log"));

export const readyWait = Duration.minutes(2);
const poll = Duration.millis(100);
const logLines = 40;

export const running = (status: LauncherStatus) => {
  const { launcher } = status;
  return launcher === null
    ? "not running"
    : `launcher pid ${launcher.pid}, daemon pid ${launcher.daemon?.pid ?? "none"}, version ${status.running ?? "none"}`;
};

const sizeOf = (file: string) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.stat(file)).pipe(
    Effect.map((info) => Number(info.size)),
    Effect.orElseSucceed(() => 0),
  );

const logSince = (file: string, offset: number) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const bytes = yield* Effect.orElseSucceed(fs.readFile(file), () => new Uint8Array());
    const lines = new TextDecoder().decode(bytes.subarray(offset)).split("\n");
    if (lines.at(-1) === "") lines.pop();
    if (lines.length === 0)
      return yield* Console.error(`pico: pico-launcher wrote nothing to ${file} since this start`);
    yield* Console.error(`pico: the output of pico-launcher since this start, from ${file}:`);
    yield* Console.error(lines.slice(-logLines).join("\n"));
  });

const madeDirectory = (dir: string) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.makeDirectory(dir, { recursive: true })).pipe(
    Effect.catchTag("PlatformError", (error) => failWith(ExitCode.failure, error.message)),
  );

const waitReady = (
  target: Target,
  before: LauncherStatus,
  child: ChildProcessSpawner.ChildProcessHandle | undefined,
  log: { readonly file: string; readonly offset: number },
) =>
  Effect.gen(function* () {
    const deadline = (yield* Clock.currentTimeMillis) + Duration.toMillis(readyWait);
    const gaveUp = (code: number, message: string) =>
      Effect.gen(function* () {
        yield* Console.log("stopped waiting");
        yield* Console.error(`pico: ${message}`);
        yield* logSince(log.file, log.offset);
        return yield* new ExitWith({ code });
      });
    while (true) {
      const status = yield* launcherStatus(target);
      if (status.launcher?.daemon?.ready === true) return status;
      const { exited } = status;
      const quit =
        status.launcher !== null
          ? undefined
          : exited !== null && exited.pid !== before.exited?.pid
            ? exited.code
            : child !== undefined && !(yield* Effect.orDie(child.isRunning))
              ? Number(yield* Effect.orDie(child.exitCode))
              : undefined;
      if (quit === 0)
        return yield* gaveUp(ExitCode.failure, "pico-launcher stopped before the daemon was ready");
      // 75: another launcher holds the home, so this start waits on that one.
      if (quit !== undefined && quit !== 75)
        return yield* gaveUp(
          quit,
          `could not start the daemon: pico-launcher exited with code ${quit}`,
        );
      if ((yield* Clock.currentTimeMillis) > deadline)
        return yield* gaveUp(
          ExitCode.failure,
          `the daemon was not ready within ${Duration.format(readyWait)}; pico-launcher keeps trying, so run \`pico status\` to check on it or \`pico stop\` to stop it`,
        );
      yield* Effect.sleep(poll);
    }
  });

export const start = (target: Target) =>
  Effect.scoped(
    Effect.gen(function* () {
      const before = yield* launcherStatus(target);
      const file = yield* logOf(target.home);
      const offset = yield* sizeOf(file);
      let child: ChildProcessSpawner.ChildProcessHandle | undefined;
      if (before.launcher !== null) {
        yield* Console.log(
          `pico is already running for ${target.home} (launcher pid ${before.launcher.pid})`,
        );
      } else {
        yield* Console.log(`starting pico for ${target.home}`);
        yield* madeDirectory(yield* Path.Path.useSync((path) => path.dirname(file)));
        child = yield* spawnBackground(target, file);
      }
      yield* Console.log("waiting for the daemon to be ready");
      const status = yield* waitReady(target, before, child, { file, offset });
      yield* Console.log(`pico is running: ${running(status)}`);
    }),
  );
