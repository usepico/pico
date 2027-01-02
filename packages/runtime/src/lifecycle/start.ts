import * as Clock from "effect/Clock";
import * as Console from "effect/Console";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import type * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { rollbackMessage } from "@usepico/daemon/failed-starts";
import { pluginsOff } from "@usepico/daemon/plugins-off";
import { pluginsOffText } from "@usepico/daemon/plugins-off-text";
import { launcherStatus, type LauncherStatus, spawnBackground } from "./launcher.ts";
import { rollbackFile, rollbackText } from "./rollback.ts";
import { untilStopped } from "./stop.ts";
import { ExitCode, ExitWith, failWith, type Target } from "./target.ts";

// pico-launcher kills a daemon that prints no ready line within 90 seconds and starts another. A new
// version may take three such starts, and the version it rolls back to one more.
export const logOf = (home: string) =>
  Path.Path.useSync((path) => path.join(home, "logs", "launcher.log"));

const readyWait = Duration.minutes(2);
const poll = Duration.millis(100);
const logLines = 40;
const tailBytes = 64 * 1024;

const running = (status: LauncherStatus) => {
  const { launcher } = status;
  return launcher === null
    ? "not running"
    : `launcher pid ${launcher.pid}, daemon pid ${
        launcher.daemon?.pid ?? "none"
      }, version ${status.running ?? "none"}`;
};

const sizeOf = (file: string) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.stat(file)).pipe(
    Effect.map((info) => Number(info.size)),
    Effect.orElseSucceed(() => 0),
  );

const tailOf = (file: string, offset: number) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const handle = yield* fs.open(file);
    const size = Number((yield* handle.stat).size);
    const from = Math.max(offset, size - tailBytes);
    if (size <= from) return [];
    const cut = from > offset;
    const start = cut ? from - 1 : from;
    const bytes = yield* handle.readAlloc(size - start, { position: BigInt(start) });
    const [first = "", ...rest] = new TextDecoder()
      .decode(Option.getOrElse(bytes, () => new Uint8Array()))
      .split("\n");
    const lines = !cut ? [first, ...rest] : first === "" ? rest : [`…${first}`, ...rest];
    if (lines.at(-1) === "") lines.pop();
    return lines;
  }).pipe(
    Effect.scoped,
    Effect.orElseSucceed((): ReadonlyArray<string> => []),
  );

const logSince = (file: string, offset: number) =>
  Effect.gen(function* () {
    const lines = yield* tailOf(file, offset);
    if (lines.length === 0)
      return yield* Console.error(
        `usepico: pico-launcher wrote nothing to ${file} since this start`,
      );
    yield* Console.error(`usepico: the output of pico-launcher since this start, from ${file}:`);
    yield* Console.error(lines.slice(-logLines).join("\n"));
  });

const madeDirectory = (dir: string) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.makeDirectory(dir, { recursive: true })).pipe(
    Effect.catchTag("PlatformError", (error) => failWith(ExitCode.failure, error.message)),
  );

// Each start that fails is progress: the wait for a daemon that is ready starts over.
const progressOf = (status: LauncherStatus) =>
  JSON.stringify([
    status.current,
    status.staged?.version,
    status.staged?.failures.length,
    status.launcher?.failures.length,
  ]);

const waitReady = (
  target: Target,
  before: LauncherStatus,
  child: ChildProcessSpawner.ChildProcessHandle | undefined,
  log: { readonly file: string; readonly offset: number },
) =>
  Effect.gen(function* () {
    let deadline = (yield* Clock.currentTimeMillis) + Duration.toMillis(readyWait);
    let progress = progressOf(before);
    const gaveUp = (code: number, message: string) =>
      Effect.gen(function* () {
        yield* Console.log("stopped waiting");
        yield* Console.error(`usepico: ${message}`);
        yield* logSince(log.file, log.offset);
        return yield* new ExitWith({ code });
      });
    let waitedOn = before.launcher?.pid;
    while (true) {
      // The child is read before the status: a child that exited 75 lost the home to a launcher
      // that this status then shows, or that has gone since.
      const childCode =
        child !== undefined && !(yield* Effect.orDie(child.isRunning))
          ? Number(yield* Effect.orDie(child.exitCode))
          : undefined;
      const status = yield* launcherStatus(target);
      if (status.launcher?.daemon?.ready === true) return status;
      if (status.staged === null && status.launcher?.failures.some(({ restricted }) => restricted))
        return yield* gaveUp(
          ExitCode.failure,
          "pico could not start, not even restricted; pico-launcher keeps trying, so run `usepico status` to check on it or `usepico stop` to stop it",
        );
      const moved = progressOf(status);
      if (moved !== progress) {
        progress = moved;
        deadline = (yield* Clock.currentTimeMillis) + Duration.toMillis(readyWait);
      }
      // A stopping launcher may be one that has recorded its exit code and not yet exited.
      if (status.launcher !== null) waitedOn = status.launcher.pid;
      else {
        const { exited } = status;
        const code = exited !== null && exited.pid !== before.exited?.pid ? exited.code : childCode;
        if (code === 0)
          return yield* gaveUp(
            ExitCode.failure,
            "pico-launcher stopped before the daemon was ready",
          );
        if (code !== undefined && code !== 75)
          return yield* gaveUp(
            code,
            `could not start the daemon: pico-launcher exited with code ${code}`,
          );
        if (child === undefined || code === 75)
          return yield* gaveUp(
            ExitCode.failure,
            `${
              waitedOn === undefined
                ? `the pico-launcher that held ${target.home}`
                : `pico-launcher (pid ${waitedOn})`
            } is gone and recorded no exit code`,
          );
      }
      if ((yield* Clock.currentTimeMillis) > deadline)
        return yield* gaveUp(
          ExitCode.failure,
          `the daemon was not ready within ${Duration.format(
            readyWait,
          )}; pico-launcher keeps trying, so run \`usepico status\` to check on it or \`usepico stop\` to stop it`,
        );
      yield* Effect.sleep(poll);
    }
  });

const showPluginsOff = (home: string, daemon: number) =>
  Effect.gen(function* () {
    const plugins = yield* pluginsOff(home, daemon);
    if (plugins.length > 0) yield* Console.log(pluginsOffText(plugins));
  });

export const start = (target: Target) =>
  Effect.scoped(
    Effect.gen(function* () {
      const rolledBackBefore = yield* rollbackText(target.home);
      let before = yield* launcherStatus(target);
      if (before.launcher?.stopping === true) {
        yield* Console.log(`waiting for pico-launcher (pid ${before.launcher.pid}) to stop`);
        before = yield* untilStopped(target, before.launcher.pid);
      }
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
      if (before.launcher?.daemon?.ready !== true)
        yield* Console.log("waiting for the daemon to be ready");
      const status = yield* waitReady(target, before, child, { file, offset });
      yield* Console.log(`pico is running: ${running(status)}`);
      const rolledBack = yield* rollbackText(target.home);
      if (Option.isSome(rolledBack) && rolledBack.value !== Option.getOrUndefined(rolledBackBefore))
        yield* Console.error(
          yield* rollbackMessage(rolledBack.value, yield* rollbackFile(target.home), file),
        );
      const daemon = status.launcher?.daemon;
      if (daemon != null) yield* showPluginsOff(target.home, daemon.pid);
    }),
  );
