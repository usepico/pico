import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Clock from "effect/Clock";
import type * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import {
  ActionFailed,
  Actions,
  CallStop,
  Hooks,
  KernelApi,
  Plugin,
  Paths,
  type Uses,
} from "@usepico/kernel-api";
import { JobId, JobsApi } from "@usepico/jobs/api";
import { LoopApi } from "@usepico/loop/api";
import { type ToolGroup, ToolsApi } from "@usepico/tools/api";
import type { SessionId } from "@usepico/transcript/api";
import { newUlid } from "@usepico/ulid";
import { ShellApi } from "./api.ts";
import { type Command, outPath, store } from "./commands.ts";
import { cancelled, interrupted } from "./ending.ts";
import {
  callMargin,
  defaultTimeout,
  deleteWait,
  foregroundWait,
  jobCallTimeout,
  livePoll,
  resumeWait,
} from "./limits.ts";
import { cwdText, deletedText, runningText, stopText } from "./model-text.ts";
import { shellName, spawn, toolName } from "./platform.ts";
import { keeper } from "./keeper.ts";
import { lastLines } from "./lines.ts";
import { doneOf, resumed } from "./resume.ts";
import { sessionStates } from "./sessions.ts";

const shellGroup: ToolGroup = {
  group: "shell",
  description: `Run ${shellName} commands.`,
  tools: [
    {
      tool: toolName,
      action: ShellApi.actions.run.name,
      resume: ShellApi.actions.resume.name,
      mode: "eager",
      context: ["cwd", "session", "call"],
      outputField: "text",
    },
  ],
};

type RootServices = Actions | Uses<typeof JobsApi.name>;

type Phase =
  | { readonly _tag: "Foreground" }
  | {
      readonly _tag: "Handoff";
      readonly keeper: Fiber.Fiber<void>;
      readonly session: SessionId;
    }
  | { readonly _tag: "Job" };

const foreground: Phase = { _tag: "Foreground" };
const jobPhase: Phase = { _tag: "Job" };

export const shell = Plugin.define(ShellApi, {
  requires: [KernelApi, LoopApi, ToolsApi, JobsApi],
  setup: () =>
    Effect.gen(function* () {
      const scope = yield* Scope.Scope;
      const commands = store(yield* Paths.data);
      // The kernel stops a call's calls when it ends, so calls that outlive a run call run as roots.
      const root = yield* Deferred.make<Context.Context<RootServices>>();

      const {
        owned,
        forget,
        stopped,
        finished,
        kept,
        abandoned,
        recovered,
        isRunningJob,
        endingOf,
        halted,
      } = keeper(commands);

      const { joined, inSession, launching } = sessionStates();
      const watching = new Map<SessionId, Set<Fiber.Fiber<void>>>();

      const inBackground = <R>(watched: Effect.Effect<void, never, R>) =>
        Effect.forkIn(
          Effect.flatMap(Deferred.await(root), (context) =>
            watched.pipe(Effect.provide(BunFileSystem.layer), Effect.provideContext(context)),
          ),
          scope,
        );

      const inBackgroundOf = <R>(session: SessionId, watched: Effect.Effect<void, never, R>) =>
        Effect.map(inBackground(watched), (fiber) => {
          const fibers = watching.get(session) ?? new Set();
          watching.set(session, fibers.add(fiber));
          fiber.addObserver(() => {
            fibers.delete(fiber);
            if (fibers.size === 0 && watching.get(session) === fibers) watching.delete(session);
          });
          return fiber;
        });

      const adopt = Effect.gen(function* () {
        for (const { id, session } of yield* commands.unsettled) {
          if (owned.has(id)) continue;
          owned.add(id);
          yield* inBackgroundOf(session, recovered(id, session));
        }
      }).pipe(Effect.provide(BunFileSystem.layer));

      const whenCallStopped = (
        command: Command,
        exited: Effect.Effect<void>,
        phase: Ref.Ref<Phase>,
      ) =>
        Effect.gen(function* () {
          if ((yield* CallStop.reason) === "shutdown") return;
          const now = yield* Ref.get(phase);
          if (now._tag === "Job") return;
          yield* stopped(command, interrupted, exited);
          if (now._tag === "Foreground") return yield* forget(command.id);
          yield* inBackgroundOf(
            now.session,
            Effect.andThen(Fiber.interrupt(now.keeper), abandoned(command, now.session)),
          );
        });

      yield* Hooks.on(
        KernelApi.hooks.started,
        () =>
          Effect.gen(function* () {
            yield* Deferred.succeed(root, yield* Effect.context<RootServices>());
            yield* inBackground(adopt);
          }),
        { stage: "extend" },
      );
      yield* Hooks.on(
        LoopApi.hooks.deleted,
        (value) =>
          joined(value.session, (state) =>
            Effect.gen(function* () {
              state.deleted = true;
              yield* launching.withPermit(Effect.void);
              const ids = yield* commands.ids(value.session);
              yield* halted(value.session, ids, cancelled);
              yield* Fiber.interruptAll([...(watching.get(value.session) ?? [])]);
              yield* Effect.forEach(ids, forget, { discard: true });
              yield* commands.removeSession(value.session);
            }),
          ).pipe(Effect.provide(BunFileSystem.layer), Effect.as(value)),
        { stage: "extend", timeout: deleteWait },
      );
      yield* Hooks.on(
        ToolsApi.hooks.register,
        (groups) => Effect.succeed([...groups, shellGroup]),
        {
          stage: "extend",
        },
      );

      return {
        run: {
          timeout: ({ timeout = defaultTimeout, session }) =>
            session === undefined
              ? Duration.sum(Duration.seconds(timeout), callMargin)
              : Duration.sum(Duration.sum(foregroundWait, jobCallTimeout), callMargin),
          run: ({ command, title, timeout = defaultTimeout, cwd, session, call }) =>
            Effect.gen(function* () {
              const id = JobId.make(yield* newUlid);
              const started = yield* Clock.currentTimeMillis;
              const meta = {
                command,
                ...(title === undefined ? {} : { title }),
                cwd,
                timeout,
                session: session ?? null,
                started,
                ...(call === undefined ? {} : { call }),
              };
              owned.add(id);
              return yield* inSession(session, (state) =>
                Effect.uninterruptibleMask((restore) =>
                  Effect.gen(function* () {
                    const launch = Effect.gen(function* () {
                      if (state?.deleted === true)
                        return yield* Effect.andThen(
                          forget(id),
                          ActionFailed.failed(deletedText.unstarted),
                        );
                      const dir = yield* commands.made(id, meta);
                      if (session !== undefined) yield* commands.live(id, session);
                      const spawned = yield* spawn(dir, cwd, timeout, command).pipe(
                        Effect.tapError(() => forget(id)),
                        Effect.mapError((message) =>
                          ActionFailed.failed(cwdText.unstarted(cwd, message)),
                        ),
                      );
                      return { dir, spawned };
                    });
                    const { dir, spawned } = yield* state === undefined
                      ? launch
                      : launching.withPermit(launch);
                    const running: Command = { id, dir, meta, pid: spawned.pid };
                    const phase = yield* Ref.make<Phase>(foreground);
                    return yield* restore(
                      Effect.gen(function* () {
                        const log = outPath(dir);
                        const ended =
                          session === undefined
                            ? yield* Effect.asSome(spawned.exited)
                            : yield* Effect.timeoutOption(spawned.exited, foregroundWait);
                        if (Option.isSome(ended) || session === undefined) {
                          const exit = yield* endingOf(running);
                          const done = yield* doneOf(commands, dir, exit);
                          yield* forget(id);
                          return done;
                        }
                        const jobStarted = yield* Deferred.make<void>();
                        const watcher = yield* Effect.uninterruptible(
                          Effect.tap(
                            inBackgroundOf(
                              session,
                              kept(
                                running,
                                session,
                                spawned.exited,
                                Effect.andThen(
                                  Ref.set(phase, jobPhase),
                                  Deferred.succeed(jobStarted, undefined),
                                ),
                              ),
                            ),
                            (keeper) =>
                              Ref.update(phase, (now): Phase =>
                                now._tag === "Job" ? now : { _tag: "Handoff", keeper, session },
                              ),
                          ),
                        );
                        yield* Effect.raceFirst(
                          Deferred.await(jobStarted),
                          Effect.asVoid(Fiber.await(watcher)),
                        );
                        if ((yield* Ref.get(phase))._tag !== "Job")
                          return yield* ActionFailed.failed(deletedText.stopped);
                        const tail = yield* commands.tail(dir);
                        return {
                          _tag: "Running",
                          job: id,
                          output: tail.text,
                          log,
                          text: runningText(tail, log, id),
                        } as const;
                      }),
                    ).pipe(
                      Effect.onInterrupt(() => whenCallStopped(running, spawned.exited, phase)),
                    );
                  }),
                ),
              );
            }).pipe(Effect.provide(BunFileSystem.layer)),
        },
        resume: {
          timeout: () => Duration.sum(resumeWait, callMargin),
          run: (input) => resumed(commands, input).pipe(Effect.provide(BunFileSystem.layer)),
        },
        tail: {
          run: ({ job }) =>
            Effect.gen(function* () {
              const entry = (yield* commands.unsettled).find(({ id }) => id === job);
              const meta =
                entry === undefined ? undefined : yield* commands.meta(entry.session, job);
              if (entry === undefined || meta === undefined) return Stream.empty;
              const dir = commands.dir(entry.session, job);
              return Stream.paginate(
                { first: true, shown: undefined as ReadonlyArray<string> | undefined },
                (state) =>
                  Effect.gen(function* () {
                    if (!state.first) yield* Effect.sleep(livePoll);
                    const over = !(yield* commands.isLive(job)) || (yield* commands.ended(dir));
                    const { bytes, fromStart } = yield* commands.window(dir);
                    const lines = lastLines(bytes, fromStart);
                    const changed = state.first || lines.join("\n") !== state.shown?.join("\n");
                    const items = !changed
                      ? []
                      : [state.first ? { command: meta.command, lines } : { lines }];
                    return [
                      items,
                      over ? Option.none() : Option.some({ first: false, shown: lines }),
                    ] as const;
                  }).pipe(Effect.provide(BunFileSystem.layer)),
              );
            }).pipe(Effect.provide(BunFileSystem.layer)),
        },
        stop: {
          run: ({ job }) =>
            Effect.gen(function* () {
              const entry = (yield* commands.unsettled).find(({ id }) => id === job);
              const command =
                entry === undefined ? undefined : yield* commands.load(entry.session, job);
              if (
                entry === undefined ||
                command === undefined ||
                !(yield* Effect.orElseSucceed(isRunningJob(command, entry.session), () => false))
              )
                return yield* ActionFailed.failed(stopText.unknown(job));
              yield* stopped(command, cancelled);
              yield* finished(command);
              return { _tag: "Stopped" } as const;
            }).pipe(Effect.provide(BunFileSystem.layer)),
        },
      };
    }),
});

export default shell;
