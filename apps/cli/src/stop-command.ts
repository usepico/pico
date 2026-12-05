import * as Clock from "effect/Clock";
import * as Command from "effect/cli/Command";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import { CommandFailed } from "./exit-code.ts";
import { home } from "./home.ts";
import { type LaunchAgent, launchAgentOf, macOnly } from "./launch-agent.ts";
import { bootout, jobOf } from "./launchctl.ts";
import { print } from "./stdout.ts";
import { durationText } from "./supervisor-status.ts";

const exitWithin = 30_000;

const removedPlist = (agent: LaunchAgent) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    if (!(yield* fs.exists(agent.file))) return false;
    yield* fs.remove(agent.file);
    return true;
  }).pipe(
    Effect.mapError(
      (error) => new CommandFailed({ message: `cannot remove ${agent.file}: ${error.message}` }),
    ),
  );

const alive = (pid: number) =>
  Effect.try(() => process.kill(pid, 0)).pipe(
    Effect.as(true),
    Effect.orElseSucceed(() => false),
  );

const exited = (dir: string, agent: LaunchAgent, pid: number) =>
  Effect.gen(function* () {
    const deadline = (yield* Clock.currentTimeMillis) + exitWithin;
    while (yield* alive(pid)) {
      if ((yield* Clock.currentTimeMillis) > deadline)
        return yield* new CommandFailed({
          message: `the supervisor, pid ${pid}, did not exit: it still runs ${durationText(exitWithin)} after launchd unloaded ${agent.label}; see ${dir}/state/supervisor/launchd.log`,
        });
      yield* Effect.sleep("100 millis");
    }
  });

export const stopCommand = Command.make(
  "stop",
  {},
  Effect.fnUntraced(function* () {
    yield* macOnly("stop");
    const dir = yield* home;
    const agent = yield* launchAgentOf(dir);
    const job = yield* jobOf(agent.service);
    if (job._tag === "NotLoaded") {
      const leftover = yield* removedPlist(agent);
      return yield* print(
        `nothing to stop: no login item was loaded for ${dir}${leftover ? `; removed the leftover ${agent.file}` : ""}`,
      );
    }
    yield* bootout(agent.service);
    if (Option.isSome(job.pid)) yield* exited(dir, agent, job.pid.value);
    yield* removedPlist(agent);
    yield* print(
      `stopped pico on ${dir}: unloaded ${agent.label}${Option.match(job.pid, {
        onNone: () => "",
        onSome: (pid) => `, and its supervisor, pid ${pid}, exited`,
      })}`,
    );
  }),
).pipe(
  Command.withDescription(
    "Unload the macOS login item for this home, wait until its supervisor has stopped the daemon and exited, and remove the plist.",
  ),
);
