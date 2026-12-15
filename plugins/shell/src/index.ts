import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Clock from "effect/Clock";
import type * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import type * as FileSystem from "effect/FileSystem";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Scope from "effect/Scope";
import {
  ActionFailed,
  Actions,
  CallStop,
  Hooks,
  KernelApi,
  Plugin,
  PluginData,
  type Uses,
} from "@pico/kernel-api";
import { JobId, JobsApi } from "@pico/plugin-jobs/api";
import { type ToolGroup, ToolsApi } from "@pico/plugin-tools/api";
import type { SessionId } from "@pico/plugin-transcript/api";
import { ShellApi } from "./api.ts";
import { type Command, outPath, store } from "./commands.ts";
import { cancelled, interrupted, killedLine, stateOf } from "./ending.ts";
import {
  callMargin,
  defaultTimeout,
  foregroundWait,
  jobCallTimeout,
  jobRetry,
  stopWait,
  watchPoll,
} from "./limits.ts";
import { cwdText, doneText, reportText, runningText, stopText } from "./model-text.ts";
import {
  isWrapper,
  killGroup,
  shellName,
  signalStop,
  spawn,
  toolName,
  windows,
} from "./platform.ts";
import { newUlid } from "./ulid.ts";

const shellGroup: ToolGroup = {
  group: "shell",
  description: `Run ${shellName} commands.`,
  tools: [
    {
      tool: toolName,
      action: ShellApi.actions.run.name,
      mode: "eager",
      context: ["cwd", "session"],
      text: "text",
    },
  ],
};

type RootServices = Actions | Uses<typeof JobsApi.name>;

export const shell = Plugin.define(ShellApi, {
  requires: [KernelApi, ToolsApi, JobsApi],
  setup: () =>
    Effect.gen(function* () {
      const scope = yield* Scope.Scope;
      const commands = store(yield* PluginData.dir);
      // The kernel stops a call's calls when it ends, so calls that outlive a run call run as roots.
      const root = yield* Deferred.make<Context.Context<RootServices>>();

      const alive = (command: Command) => isWrapper(command.pid, command.id);

      const untilEnded = (command: Command) =>
        Effect.gen(function* () {
          while (!(yield* commands.ended(command.dir)) && (yield* alive(command)))
            yield* Effect.sleep(watchPoll);
        });

      const stopped = (command: Command, reason: string, exited?: Effect.Effect<void>) =>
        Effect.gen(function* () {
          if (yield* commands.ended(command.dir)) return;
          if (exited === undefined && !(yield* alive(command))) return;
          yield* commands.stopLine(command.dir, killedLine(reason));
          yield* signalStop(command.pid);
          // taskkill ends the wrapper before it can write the exit file.
          if (windows) yield* commands.exitLine(command.dir, killedLine(reason));
          const ended = yield* Effect.timeoutOption(exited ?? untilEnded(command), stopWait);
          if (Option.isSome(ended) || (yield* commands.ended(command.dir))) return;
          yield* commands.exitLine(command.dir, killedLine(reason));
          yield* killGroup(command.pid);
        });

      const whenCallStopped = (command: Command, exited: Effect.Effect<void>) =>
        Effect.flatMap(CallStop.reason, (reason) =>
          reason === "shutdown"
            ? Effect.void
            : Effect.andThen(stopped(command, interrupted, exited), commands.settled(command.id)),
        );

      const retried = <A, R>(effect: Effect.Effect<A, ActionFailed, R>, what: string, job: JobId) =>
        effect.pipe(
          Effect.retry({ schedule: Schedule.spaced(jobRetry.every), times: jobRetry.times }),
          Effect.tapCause((cause) =>
            Effect.logWarning(
              `pico/shell could not ${what}; it tries again when it next starts`,
              cause,
            ).pipe(Effect.annotateLogs({ job })),
          ),
        );

      const finished = (command: Command) =>
        Effect.gen(function* () {
          const ending = yield* commands.ending(command.dir);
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
          yield* commands.settled(command.id);
        });

      // pico/jobs answers Duplicate to a start it already recorded, so a start whose answer was lost
      // succeeds when it runs again.
      const startJob = (command: Command, session: SessionId) =>
        Effect.gen(function* () {
          if (yield* commands.isJob(command.dir)) return;
          yield* retried(
            Actions.call(
              JobsApi.actions.start,
              {
                id: command.id,
                session,
                title: command.meta.command,
                cancel: ShellApi.actions.stop.name,
              },
              { timeout: jobCallTimeout },
            ),
            "start a command's job",
            command.id,
          );
          yield* commands.markJob(command.dir);
        });

      const kept = (
        command: Command,
        session: SessionId,
        ended: Effect.Effect<void, never, FileSystem.FileSystem>,
        jobStarted?: Deferred.Deferred<void, ActionFailed>,
      ) =>
        Effect.gen(function* () {
          yield* startJob(command, session);
          if (jobStarted !== undefined) yield* Deferred.succeed(jobStarted, undefined);
          yield* ended;
          yield* finished(command);
        }).pipe(
          Effect.tapError((error) =>
            jobStarted === undefined ? Effect.void : Deferred.fail(jobStarted, error),
          ),
          Effect.ignore,
        );

      const inBackground = <R>(watched: Effect.Effect<void, never, R>) =>
        Effect.flatMap(Deferred.await(root), (context) =>
          Effect.forkIn(
            watched.pipe(Effect.provide(BunFileSystem.layer), Effect.provideContext(context)),
            scope,
          ),
        );

      const adopt = Effect.gen(function* () {
        for (const { id, session } of yield* commands.unsettled) {
          const command = yield* commands.load(session, id);
          if (command === undefined) yield* commands.settled(id);
          else yield* inBackground(kept(command, session, untilEnded(command)));
        }
      }).pipe(Effect.provide(BunFileSystem.layer));

      yield* Hooks.on(KernelApi.hooks.started, () =>
        Effect.gen(function* () {
          yield* Deferred.succeed(root, yield* Effect.context<RootServices>());
          yield* inBackground(adopt);
        }),
      );
      yield* Hooks.on(ToolsApi.hooks.expose, (groups) => Effect.succeed([...groups, shellGroup]));

      return {
        run: {
          timeout: ({ timeout = defaultTimeout, session }) =>
            session === undefined
              ? Duration.sum(Duration.seconds(timeout), callMargin)
              : Duration.sum(Duration.sum(foregroundWait, jobCallTimeout), callMargin),
          run: ({ command, timeout = defaultTimeout, cwd, session }) =>
            Effect.gen(function* () {
              const id = JobId.make(yield* newUlid);
              const started = yield* Clock.currentTimeMillis;
              const meta = { command, cwd, timeout, session: session ?? null, started };
              const waited = yield* Effect.uninterruptibleMask((restore) =>
                Effect.gen(function* () {
                  const dir = yield* commands.made(id, meta);
                  if (session !== undefined) yield* commands.live(id, session);
                  const spawned = yield* spawn(dir, cwd, timeout, command).pipe(
                    Effect.tapError(() => commands.settled(id)),
                    Effect.mapError((message) =>
                      ActionFailed.failed(cwdText.unstarted(cwd, message)),
                    ),
                  );
                  const running: Command = { id, dir, meta, pid: spawned.pid };
                  const ended = yield* restore(
                    session === undefined
                      ? Effect.asSome(spawned.exited)
                      : Effect.timeoutOption(spawned.exited, foregroundWait),
                  ).pipe(Effect.onInterrupt(() => whenCallStopped(running, spawned.exited)));
                  if (Option.isSome(ended) || session === undefined)
                    return { _tag: "Ended", dir } as const;
                  const jobStarted = yield* Deferred.make<void, ActionFailed>();
                  yield* inBackground(kept(running, session, spawned.exited, jobStarted));
                  return { _tag: "Kept", dir, jobStarted } as const;
                }),
              );
              const log = outPath(waited.dir);
              if (waited._tag === "Ended") {
                const exit = yield* commands.ending(waited.dir);
                const tail = yield* commands.tail(waited.dir);
                const done = {
                  _tag: "Done",
                  exit,
                  output: tail.text,
                  cut: tail.cut,
                  ...(tail.cut ? { log } : {}),
                  text: doneText(tail, log, exit),
                } as const;
                yield* commands.settled(id);
                return done;
              }
              yield* Deferred.await(waited.jobStarted);
              const tail = yield* commands.tail(waited.dir);
              return {
                _tag: "Running",
                job: id,
                output: tail.text,
                log,
                text: runningText(tail, log, id),
              } as const;
            }).pipe(Effect.provide(BunFileSystem.layer)),
        },
        stop: {
          run: ({ job }) =>
            Effect.gen(function* () {
              const entry = (yield* commands.unsettled).find(({ id }) => id === job);
              const command =
                entry === undefined ? undefined : yield* commands.load(entry.session, job);
              if (command === undefined) return yield* ActionFailed.failed(stopText.unknown(job));
              yield* stopped(command, cancelled);
              yield* finished(command);
              return { _tag: "Stopped" } as const;
            }).pipe(Effect.provide(BunFileSystem.layer)),
        },
      };
    }),
});

export default shell;
