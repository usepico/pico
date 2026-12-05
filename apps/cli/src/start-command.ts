import * as Command from "effect/cli/Command";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import { answeringSupervisor, launchUp, upText } from "./daemon-up.ts";
import { CommandFailed } from "./exit-code.ts";
import { home } from "./home.ts";
import { type LaunchAgent, launchAgentOf, macOnly } from "./launch-agent.ts";
import { bootstrap, type Job, jobOf, kickstart } from "./launchctl.ts";
import { print } from "./stdout.ts";
import { supervisorStatus } from "./supervisor-client.ts";

const writePlist = (agent: LaunchAgent) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const current = yield* Effect.option(fs.readFileString(agent.file));
    if (Option.contains(current, agent.content)) return false;
    const dir = path.dirname(agent.file);
    const temp = path.join(dir, `.${agent.label}.plist.tmp`);
    yield* fs.makeDirectory(dir, { recursive: true });
    yield* fs.writeFileString(temp, agent.content);
    yield* fs.rename(temp, agent.file);
    return true;
  }).pipe(
    Effect.mapError(
      (error) => new CommandFailed({ message: `cannot write ${agent.file}: ${error.message}` }),
    ),
  );

const runningPid = (job: Job) =>
  job._tag === "Loaded" ? Option.getOrUndefined(job.pid) : undefined;

const loadedLines = (agent: LaunchAgent, job: Job, changed: boolean) =>
  Effect.gen(function* () {
    if (job._tag === "NotLoaded") {
      yield* bootstrap(agent.domain, agent.file);
      return [`loaded ${agent.label} from ${agent.file}`];
    }
    const pid = runningPid(job);
    if (pid === undefined) {
      yield* kickstart(agent.service);
      return [`started ${agent.label}`];
    }
    return [
      `${agent.label} already runs the supervisor, pid ${pid}`,
      ...(changed
        ? [
            `the running login item still uses its old plist: ${agent.file} changed; run pico-agent daemon stop, then pico-agent daemon start, to apply it`,
          ]
        : []),
    ];
  });

// realPath fails on a home that does not exist yet, and the label hashes the real path.
export const loginItemOf = (dir: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    yield* fs.makeDirectory((yield* Path.Path).join(dir, "state", "supervisor"), {
      recursive: true,
      mode: 0o700,
    });
    return yield* launchAgentOf(dir);
  });

export const startedLines = (dir: string, agent: LaunchAgent, job: Job) =>
  Effect.gen(function* () {
    if (!(yield* (yield* FileSystem.FileSystem).exists(agent.supervisor)))
      return yield* new CommandFailed({
        message: `the daemon was not started: ${agent.supervisor} does not exist; build it with bun run build:supervisor in the checkout`,
      });
    const answering = yield* Effect.option(supervisorStatus(dir));
    if (Option.isSome(answering) && answering.value.supervisorPid !== runningPid(job))
      return yield* new CommandFailed({
        message: `the login item was not started: a supervisor that launchd did not start runs on ${dir}, pid ${answering.value.supervisorPid}; stop it, then run pico-agent daemon start again`,
      });
    const notes = yield* loadedLines(agent, job, yield* writePlist(agent));
    const first = yield* answeringSupervisor(dir, agent.label);
    const up = yield* launchUp(dir, first.launch);
    return [...notes, yield* upText(up)];
  });

export const startCommand = Command.make(
  "start",
  {},
  Effect.fnUntraced(function* () {
    yield* macOnly("start");
    const dir = yield* home;
    const agent = yield* loginItemOf(dir);
    const lines = yield* startedLines(dir, agent, yield* jobOf(agent.service));
    yield* print(lines.join("\n"));
  }, Effect.scoped),
).pipe(
  Command.withDescription(
    "Install and load the macOS login item that runs the supervisor for this home, wait until the daemon is up, and print the plugins it turned off.",
  ),
);
