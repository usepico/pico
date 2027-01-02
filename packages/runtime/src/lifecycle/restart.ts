import * as Effect from "effect/Effect";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { exitsOnInterrupt } from "../interrupted.ts";
import { refuseBadConfig } from "./config.ts";
import { start } from "./start.ts";
import { stop } from "./stop.ts";
import { ExitCode, ExitWith, failWith, type Target } from "./target.ts";

export const handedOverFlag = "handed-over";

export const stopThenStart = (target: Target) => Effect.andThen(stop(target), start(target));

const helperCommand = (
  target: Target,
  command: "restart" | "update",
  progress: "stdout" | "stderr",
  handedOver: string | undefined,
) =>
  ChildProcess.make(
    process.execPath,
    [
      ...process.execArgv,
      ...process.argv.slice(1, 2),
      "--home",
      target.home,
      command,
      `--${handedOverFlag}`,
      ...(handedOver === undefined ? [] : [handedOver]),
    ],
    {
      cwd: target.home,
      detached: true,
      windowsHide: true,
      stdin: "ignore",
      stdout: progress === "stderr" ? 2 : "inherit",
      stderr: "inherit",
    },
  );

// The helper leads its own process group and session, so whatever ends this caller (the daemon's
// exit taking a repl cell's group, Ctrl-C, a closed terminal) leaves it running. Unref'ing it
// stops the scope from killing it when this wait is interrupted.
export const inOwnGroup = (
  target: Target,
  command: "restart" | "update",
  progress: "stdout" | "stderr",
  handedOver?: string,
) =>
  Effect.scoped(
    Effect.gen(function* () {
      const handle = yield* ChildProcessSpawner.ChildProcessSpawner.use((spawner) =>
        spawner.spawn(helperCommand(target, command, progress, handedOver)),
      );
      yield* Effect.asVoid(handle.unref);
      const code = Number(yield* handle.exitCode);
      if (code !== 0) return yield* new ExitWith({ code });
    }).pipe(
      Effect.catchTag("PlatformError", (error) =>
        failWith(ExitCode.failure, `could not ${command} pico: ${error.message}`),
      ),
      exitsOnInterrupt,
    ),
  );

export const restart = (
  target: Target,
  { progress }: { readonly progress: "stdout" | "stderr" } = { progress: "stdout" },
) =>
  Effect.andThen(
    refuseBadConfig(target, { verb: "restarted" }),
    inOwnGroup(target, "restart", progress),
  );
