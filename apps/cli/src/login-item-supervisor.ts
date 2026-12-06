import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import { CommandFailed } from "./exit-code.ts";
import { type LaunchAgent, removedPlist } from "./launch-agent.ts";
import { bootout, type Job, jobOf, runningPid } from "./launchctl.ts";
import { supervisorStatus, type SupervisorStatus } from "@pico/protocol";
import { durationText } from "./duration-text.ts";

const answerWithin = 15_000;
const shownLines = 5;

const launchdLog = (home: string) => `${home}/state/supervisor/launchd.log`;

export const launchdLogSize = (home: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const info = yield* Effect.option(fs.stat(launchdLog(home)));
    return Option.match(info, { onNone: () => 0, onSome: ({ size }) => Number(size) });
  });

const loggedSince = (home: string, offset: number) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const bytes = yield* fs
      .readFile(launchdLog(home))
      .pipe(Effect.orElseSucceed(() => new Uint8Array()));
    return new TextDecoder()
      .decode(bytes.subarray(offset))
      .split("\n")
      .filter((line) => line !== "")
      .slice(-shownLines);
  });

// launchctl print counts every spawn of a job in runs, the one running now included.
const runsBefore = (job: Job) =>
  job._tag === "NotLoaded" ? 0 : job.runs - (Option.isSome(job.pid) ? 1 : 0);

const ended = (job: Job, before: number) =>
  job._tag === "Loaded" && (job.runs > before + 1 || (job.runs > before && Option.isNone(job.pid)));

const unloaded = (home: string, agent: LaunchAgent, offset: number) =>
  Effect.gen(function* () {
    yield* bootout(agent.service);
    yield* removedPlist(agent);
    const output = yield* loggedSince(home, offset);
    return yield* new CommandFailed({
      message: [
        `the login item was not started: the supervisor that launchd ran exited before it answered; unloaded ${agent.label} and removed ${agent.file}`,
        ...(output.length === 0
          ? []
          : [`${launchdLog(home)} ends with:`, ...output.map((line) => `  ${line}`)]),
      ].join("\n"),
    });
  });

const silent = (home: string, agent: LaunchAgent, job: Job, why: string) => {
  const pid = runningPid(job);
  return new CommandFailed({
    message:
      pid === undefined
        ? `no supervisor answered on ${home} within ${durationText(answerWithin)} after launchd started ${agent.label}: ${why}; see ${launchdLog(home)}`
        : `the supervisor that launchd runs for ${home}, pid ${pid}, did not answer within ${durationText(answerWithin)}: ${why}; replace it with pico-agent daemon stop, then pico-agent daemon start`,
  });
};

export const askedFirst = (home: string) =>
  Effect.gen(function* () {
    const deadline = (yield* Clock.currentTimeMillis) + answerWithin;
    return { deadline, answer: yield* Effect.result(supervisorStatus(home)) };
  });

type Waited =
  | { readonly _tag: "Answered"; readonly status: SupervisorStatus }
  | { readonly _tag: "Ended" }
  | { readonly _tag: "Silent" };

export const loginItemSupervisor = (
  home: string,
  agent: LaunchAgent,
  loadedBefore: Job,
  logOffset: number,
  unanswered: { readonly deadline: number; readonly why: string },
) =>
  Effect.gen(function* () {
    const before = runsBefore(loadedBefore);
    let why = unanswered.why;
    const polled = Effect.gen(function* () {
      while (true) {
        const status = yield* Effect.result(supervisorStatus(home));
        const job = yield* jobOf(agent.service);
        if (status._tag === "Success" && status.success.supervisorPid === runningPid(job))
          return { _tag: "Answered", status: status.success } as const;
        if (status._tag === "Failure") why = status.failure.why;
        if (ended(job, before)) return { _tag: "Ended" } as const;
        yield* Effect.sleep("100 millis");
      }
    });
    const left = Math.max(0, unanswered.deadline - (yield* Clock.currentTimeMillis));
    const waited: Waited = yield* polled.pipe(
      Effect.timeoutOrElse({
        duration: left,
        orElse: () => Effect.succeed({ _tag: "Silent" } as const),
      }),
    );
    switch (waited._tag) {
      case "Answered":
        return waited.status;
      case "Ended":
        return yield* unloaded(home, agent, logOffset);
      case "Silent":
        return yield* silent(home, agent, loadedBefore, why);
    }
  });
