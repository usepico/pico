import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import type * as PlatformError from "effect/PlatformError";
import { ActionFailed, Actions } from "@usepico/kernel-api";
import { type JobId, JobsApi } from "@usepico/jobs/api";
import type { SessionId } from "@usepico/transcript/api";
import { ShellApi } from "./api.ts";
import { type Command, outPath, type Store } from "./commands.ts";
import { cancelled, interrupted, killedLine, stateOf } from "./ending.ts";
import {
  deadWait,
  jobCallTimeout,
  jobRetry,
  launchBound,
  pollGone,
  stopWait,
  watchPoll,
} from "./limits.ts";
import { reportText } from "./model-text.ts";
import { carriers, carrying, isWrapper, killGroup, reap, signalStop, windows } from "./platform.ts";

type Handle = Pick<Command, "id" | "dir" | "pid">;
type Ended = Omit<Handle, "pid"> & { readonly pid?: number };

export const keeper = (commands: Store) => {
  const owned = new Set<JobId>();

  const alive = (command: Handle) => isWrapper(command.pid, command.id);

  const untilEnded = (command: Handle) =>
    Effect.gen(function* () {
      while (!(yield* commands.ended(command.dir)) && (yield* alive(command)))
        yield* Effect.sleep(watchPoll);
    });

  const forget = (id: JobId) =>
    Effect.andThen(
      commands.settled(id),
      Effect.sync(() => owned.delete(id)),
    );

  const recorded = <R>(write: Effect.Effect<void, PlatformError.PlatformError, R>, job: JobId) =>
    write.pipe(
      Effect.catch((error) =>
        Effect.logWarning("pico/shell could not record why a command was stopped", error).pipe(
          Effect.annotateLogs({ job }),
        ),
      ),
    );

  const stopped = (command: Handle, reason: string, exited?: Effect.Effect<void>) =>
    Effect.gen(function* () {
      if (yield* commands.ended(command.dir)) return;
      if (exited === undefined && !(yield* alive(command))) return;
      yield* recorded(commands.stopLine(command.dir, killedLine(reason)), command.id);
      yield* signalStop(command.pid);
      // taskkill ends the wrapper before it can write the exit file.
      if (windows) yield* recorded(commands.exitLine(command.dir, killedLine(reason)), command.id);
      const ended = yield* Effect.timeoutOption(exited ?? untilEnded(command), stopWait);
      if (Option.isSome(ended)) return;
      yield* recorded(commands.exitLine(command.dir, killedLine(reason)), command.id);
      yield* killGroup(command.pid);
    });

  const running = (session: SessionId, ids: ReadonlySet<JobId>) =>
    windows
      ? Effect.gen(function* () {
          const found = new Map<JobId, number>();
          for (const id of ids) {
            const dir = commands.dir(session, id);
            const pid = yield* commands.pid(dir);
            if (
              pid !== undefined &&
              (yield* commands.isLive(id)) &&
              !(yield* commands.ended(dir)) &&
              (yield* isWrapper(pid, id))
            )
              found.set(id, pid);
          }
          return found;
        })
      : carriers(ids);

  const halted = (session: SessionId, ids: ReadonlySet<JobId>, reason: string) =>
    Effect.gen(function* () {
      yield* Effect.forEach(
        yield* running(session, ids),
        ([id, pid]) => stopped({ id, dir: commands.dir(session, id), pid }, reason),
        { concurrency: "unbounded", discard: true },
      );
      const dead = Effect.gen(function* () {
        for (;;) {
          const left = yield* running(session, ids);
          if (left.size === 0) return;
          yield* Effect.forEach(left.values(), killGroup, { discard: true });
          yield* Effect.sleep(pollGone);
        }
      });
      if (Option.isNone(yield* Effect.timeoutOption(dead, deadWait)))
        return yield* ActionFailed.failed("pico/shell could not stop the commands of the session");
    });

  // The wrapper's pid file is not needed: the wrapper's arguments name the job on Unix.
  const handleOf = (session: SessionId, id: JobId) =>
    Effect.gen(function* () {
      const dir = commands.dir(session, id);
      const pid =
        (yield* commands.pid(dir)) ?? (windows ? undefined : (yield* carriers([id])).get(id));
      return pid === undefined ? undefined : ({ id, dir, pid } satisfies Handle);
    });

  const retried = <A, R>(effect: Effect.Effect<A, ActionFailed, R>, what: string, job: JobId) =>
    effect.pipe(
      Effect.tapError((error) =>
        Effect.logWarning(`pico/shell could not ${what}; it tries again`, error).pipe(
          Effect.annotateLogs({ job }),
        ),
      ),
      Effect.retry({ schedule: jobRetry }),
    );

  const endingOf = (command: Ended) =>
    Effect.gen(function* () {
      if (command.pid !== undefined && !(yield* commands.ended(command.dir)))
        yield* reap(command.pid, command.id);
      const ending = yield* commands.ending(command.dir);
      if (ending._tag === "Lost")
        yield* Effect.logWarning("pico/shell found no record of how a command ended").pipe(
          Effect.annotateLogs({ job: command.id }),
        );
      return ending;
    });

  const finished = (command: Ended) =>
    Effect.gen(function* () {
      const ending = yield* endingOf(command);
      const tail = yield* commands.tail(command.dir);
      yield* retried(
        Actions.call(
          JobsApi.actions.finish,
          {
            id: command.id,
            state: stateOf(ending),
            report: reportText(tail, outPath(command.dir), ending),
          },
          { timeout: jobCallTimeout },
        ),
        "finish a command's job",
        command.id,
      );
      yield* forget(command.id);
    });

  // pico/jobs answers Duplicate to a start it already recorded, so a start whose answer was lost
  // succeeds when it runs again.
  const startJob = (command: Command, session: SessionId) =>
    Effect.gen(function* () {
      if (yield* commands.isJob(command.dir)) return true;
      const { start } = command.meta;
      if (start === null) return yield* Effect.die("a command with a session has no start");
      const answer = yield* retried(
        Actions.call(
          JobsApi.actions.start,
          {
            id: command.id,
            session,
            title: command.meta.title?.trim() || command.meta.command,
            start,
            cancel: ShellApi.actions.stop.name,
          },
          { timeout: jobCallTimeout },
        ),
        "start a command's job",
        command.id,
      );
      if (answer._tag === "NoSession") return false;
      yield* commands.markJob(command.dir);
      return true;
    });

  const kept = (
    command: Command,
    session: SessionId,
    ended: Effect.Effect<void, never, FileSystem.FileSystem>,
    onJob: Effect.Effect<void> = Effect.void,
  ) =>
    Effect.gen(function* () {
      if (!(yield* startJob(command, session))) {
        yield* stopped(command, cancelled);
        return yield* forget(command.id);
      }
      yield* onJob;
      yield* ended;
      yield* finished(command);
    }).pipe(Effect.ignore);

  const listedRunning = <E, R>(
    command: Ended,
    listed: Effect.Effect<{ readonly jobs: ReadonlyArray<{ id: JobId; state: string }> }, E, R>,
  ) =>
    Effect.gen(function* () {
      if (yield* commands.isJob(command.dir)) return true;
      return (yield* listed).jobs.some(({ id, state }) => id === command.id && state === "running");
    });

  const listJobs = (session: SessionId) =>
    Actions.call(JobsApi.actions.list, { session }, { timeout: jobCallTimeout });

  // pico/jobs lists a job whose start it recorded even when the answer to that start was lost.
  const isRunningJob = (command: Handle, session: SessionId) =>
    listedRunning(command, listJobs(session));

  const abandoned = (command: Ended, session: SessionId) =>
    Effect.gen(function* () {
      const job = yield* listedRunning(
        command,
        retried(listJobs(session), "list a session's jobs", command.id),
      );
      yield* job ? finished(command) : forget(command.id);
    }).pipe(Effect.ignore);

  const recovered = (id: JobId, session: SessionId) =>
    Effect.gen(function* () {
      const dir = commands.dir(session, id);
      let command: Command | undefined;
      while (command === undefined) {
        const meta = yield* commands.meta(session, id);
        if (meta === undefined) {
          const left = yield* Effect.option(handleOf(session, id));
          if (Option.isNone(left)) return yield* forget(id);
          if (left.value !== undefined) yield* untilEnded(left.value);
          return yield* abandoned(left.value ?? { id, dir }, session);
        }
        const carried = yield* carrying(id);
        const pid = yield* commands.pid(dir);
        if (pid !== undefined) command = { id, dir, meta, pid };
        else if (
          !carried &&
          (yield* Clock.currentTimeMillis) - meta.started >= Duration.toMillis(launchBound)
        )
          return yield* forget(id);
        else yield* Effect.sleep(watchPoll);
      }
      const ending = yield* commands.endedAs(dir);
      if (
        ending?._tag === "Killed" &&
        ending.reason === interrupted &&
        !(yield* commands.isJob(dir))
      )
        return yield* abandoned(command, session);
      yield* kept(command, session, untilEnded(command));
    });

  return {
    owned,
    untilEnded,
    forget,
    stopped,
    finished,
    kept,
    abandoned,
    recovered,
    isRunningJob,
    endingOf,
    halted,
    handleOf,
  };
};
