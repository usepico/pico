import * as Command from "effect/cli/Command";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import { launchUp, upText } from "./daemon-up.ts";
import { CommandFailed } from "./exit-code.ts";
import { home } from "./home.ts";
import { type LaunchAgent, launchAgentOf, macOnly } from "./launch-agent.ts";
import { bootstrap, type Job, jobOf, kickstart, runningPid } from "./launchctl.ts";
import { askedFirst, launchdLogSize, loginItemSupervisor } from "./login-item-supervisor.ts";
import { print } from "./stdout.ts";
import { noSupervisor, unavailable } from "./supervisor-client.ts";

const writePlist = (agent: LaunchAgent) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const current = yield* Effect.option(fs.readFileString(agent.file));
    if (Option.contains(current, agent.content)) return false;
    const dir = path.dirname(agent.file);
    yield* fs.makeDirectory(dir, { recursive: true });
    const temp = yield* fs.makeTempFileScoped({ directory: dir, prefix: `.${agent.label}.` });
    yield* fs.writeFileString(temp, agent.content);
    yield* fs.rename(temp, agent.file);
    return true;
  }).pipe(
    Effect.scoped,
    Effect.mapError(
      (error) => new CommandFailed({ message: `cannot write ${agent.file}: ${error.message}` }),
    ),
  );

const alreadyLoaded = (agent: LaunchAgent, job: Job, changed: boolean) =>
  Effect.gen(function* () {
    const pid = runningPid(job);
    if (pid === undefined) yield* kickstart(agent.service);
    return [
      pid === undefined
        ? `started ${agent.label}`
        : `${agent.label} already runs the supervisor, pid ${pid}`,
      ...(changed
        ? [
            `warning: ${agent.file} changed on disk; run pico-agent daemon stop, then pico-agent daemon start, to load it`,
          ]
        : []),
    ];
  });

// Another start can load the job between this one's launchctl print and its bootstrap, from the
// plist that both write, so the job it loaded has no older plist to warn of.
const loaded = (agent: LaunchAgent, job: Job, changed: boolean) =>
  Effect.gen(function* () {
    if (job._tag === "Loaded") return { job, lines: yield* alreadyLoaded(agent, job, changed) };
    const booted = yield* Effect.result(bootstrap(agent.domain, agent.file));
    if (booted._tag === "Success")
      return { job, lines: [`loaded ${agent.label} from ${agent.file}`] };
    if (booted.failure._tag !== "CommandFailed") return yield* booted.failure;
    const now = yield* jobOf(agent.service);
    if (now._tag === "NotLoaded") return yield* booted.failure;
    return { job: now, lines: yield* alreadyLoaded(agent, now, false) };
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

export const started = (dir: string, agent: LaunchAgent, job: Job) =>
  Effect.gen(function* () {
    if (!(yield* (yield* FileSystem.FileSystem).exists(agent.supervisor)))
      return yield* new CommandFailed({
        message: `the daemon was not started: ${agent.supervisor} does not exist; build it with bun run build:supervisor in the checkout`,
      });
    const first = yield* askedFirst(dir);
    if (first.answer._tag === "Failure" && first.answer.failure._tag === "Stopping")
      return yield* unavailable(noSupervisor(dir, first.answer.failure));
    if (first.answer._tag === "Success" && first.answer.success.supervisorPid !== runningPid(job))
      return yield* new CommandFailed({
        message: `the login item was not started: a supervisor that launchd did not start runs on ${dir}, pid ${first.answer.success.supervisorPid}; stop it, then run pico-agent daemon start again`,
      });
    const logOffset = yield* launchdLogSize(dir);
    const { job: loadedJob, lines } = yield* loaded(agent, job, yield* writePlist(agent));
    yield* print(lines.join("\n"));
    const supervisor =
      first.answer._tag === "Success"
        ? first.answer.success
        : yield* loginItemSupervisor(dir, agent, loadedJob, logOffset, {
            deadline: first.deadline,
            why: first.answer.failure.why,
          });
    yield* print(yield* upText(yield* launchUp(dir, supervisor.launch)));
  });

export const startCommand = Command.make(
  "start",
  {},
  Effect.fnUntraced(function* () {
    yield* macOnly("start");
    const dir = yield* home;
    const agent = yield* loginItemOf(dir);
    yield* started(dir, agent, yield* jobOf(agent.service));
  }, Effect.scoped),
).pipe(
  Command.withDescription(
    "Install and load the macOS login item that runs the supervisor for this home, wait until the daemon is up, and print the plugins it turned off.",
  ),
);
