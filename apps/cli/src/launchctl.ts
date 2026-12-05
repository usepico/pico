import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Stream from "effect/Stream";
import { CommandFailed, Unavailable } from "./exit-code.ts";
import { durationText } from "./supervisor-status.ts";

export type Job =
  | { readonly _tag: "NotLoaded" }
  | { readonly _tag: "Loaded"; readonly pid: Option.Option<number>; readonly runs: number };

export const runningPid = (job: Job) =>
  job._tag === "Loaded" ? Option.getOrUndefined(job.pid) : undefined;

const answerWithin = 10_000;

const text = <E>(stream: Stream.Stream<Uint8Array, E>) =>
  Stream.mkString(Stream.decodeText(stream));

const launchctl = (args: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const handle = yield* spawner.spawn(
      ChildProcess.make("launchctl", args, { forceKillAfter: "1 second" }),
    );
    const [stdout, stderr] = yield* Effect.all([text(handle.stdout), text(handle.stderr)], {
      concurrency: 2,
    });
    return { code: Number(yield* handle.exitCode), stdout, stderr };
  }).pipe(
    Effect.scoped,
    Effect.mapError(
      (error) => new CommandFailed({ message: `could not run launchctl: ${error.message}` }),
    ),
    Effect.timeoutOrElse({
      duration: answerWithin,
      orElse: () =>
        Effect.fail(
          new Unavailable({
            message: `launchd did not answer: launchctl ${args.join(" ")} did not finish within ${durationText(answerWithin)}`,
          }),
        ),
    }),
  );

const done = (args: ReadonlyArray<string>) =>
  Effect.flatMap(launchctl(args), ({ code, stdout, stderr }) =>
    code === 0
      ? Effect.void
      : Effect.fail(
          new CommandFailed({
            message: `launchd refused: launchctl ${args.join(" ")} exited with ${code}: ${(stderr || stdout).trim()}`,
          }),
        ),
  );

const pidLine = /^\s*pid = (\d+)$/mu;
const runsLine = /^\s*runs = (\d+)$/mu;

export const jobOf = (service: string) =>
  Effect.map(launchctl(["print", service]), ({ code, stdout }): Job => {
    if (code !== 0) return { _tag: "NotLoaded" };
    const pid = pidLine.exec(stdout)?.[1];
    const runs = runsLine.exec(stdout)?.[1];
    return {
      _tag: "Loaded",
      pid: Option.map(Option.fromUndefinedOr(pid), Number),
      runs: runs === undefined ? 0 : Number(runs),
    };
  });

export const bootstrap = (domain: string, file: string) => done(["bootstrap", domain, file]);

export const kickstart = (service: string) => done(["kickstart", service]);

export const bootout = (service: string) => done(["bootout", service]);
