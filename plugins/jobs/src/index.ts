import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import {
  ActionFailed,
  Actions,
  Hooks,
  Kernel,
  KernelApi,
  Paths,
  Plugin,
} from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { type ExposedTool, type ToolGroup, ToolsApi } from "@usepico/tools/api";
import { type Job, JobsApi } from "./api.ts";
import { archiveWait, cancelWait, endedShown, idleWait, maxWait } from "./limits.ts";
import {
  cancelText,
  finishText,
  forcedReport,
  listText,
  noticeText,
  startText,
  waitText,
} from "./model-text.ts";
import { type Ended, openStore } from "./store.ts";

const tool = (name: string, action: "list" | "wait" | "cancel"): ExposedTool => ({
  tool: name,
  action: JobsApi.actions[action].name,
  mode: "eager",
  context: ["session"],
  outputField: "text",
});

const rerunnable = (name: string, action: "list" | "wait"): ExposedTool => ({
  ...tool(name, action),
  resume: JobsApi.actions[action].name,
});

const jobsGroup: ToolGroup = {
  group: "jobs",
  description: "List, wait for and cancel this session's background jobs.",
  tools: [rerunnable("jobs", "list"), rerunnable("wait", "wait"), tool("cancel", "cancel")],
};

export const jobs = Plugin.define(JobsApi, {
  requires: [KernelApi, LoopApi, ToolsApi],
  setup: () =>
    Effect.gen(function* () {
      const scope = yield* Scope.Scope;
      const store = yield* openStore(yield* Paths.data);
      const send = ({ job, report }: Ended) =>
        Actions.call(LoopApi.actions.notify, {
          session: job.session,
          id: job.id,
          text: noticeText(job, report),
        }).pipe(
          Effect.andThen(store.delivered(job.id)),
          Effect.as(true),
          Effect.catchCause((cause) =>
            Effect.as(
              Effect.logWarning(
                "pico/jobs could not deliver a job's report; it tries again when another job's report goes out or when it next starts",
                cause,
              ),
              false,
            ),
          ),
          Effect.annotateLogs({ job: job.id, session: job.session }),
        );
      const resendAll = Effect.flatMap(Effect.orDie(store.undelivered), (all) =>
        Effect.forEach(all, send, { discard: true }),
      );
      const resends = yield* Queue.dropping<void>(1);
      const deliver = (ended: Ended) =>
        Effect.flatMap(send(ended), (sent) =>
          sent ? Effect.asVoid(Queue.offer(resends, undefined)) : Effect.void,
        );
      const forceCancel = (job: Job, message: string) =>
        Effect.gen(function* () {
          const at = yield* Clock.currentTimeMillis;
          const report = forcedReport(job, message);
          const ended = yield* Effect.orDie(store.end(job.id, { state: "cancelled", report, at }));
          if (ended !== undefined) yield* deliver(ended);
        }).pipe(Effect.uninterruptible);
      const stop = (job: Job) =>
        Effect.gen(function* () {
          const outcome = yield* Kernel.call(job.cancel, { job: job.id }, { timeout: cancelWait });
          if (outcome._tag === "Failure") yield* forceCancel(job, outcome.message);
        });
      yield* Hooks.on(
        LoopApi.hooks.archived,
        (value) =>
          Effect.as(
            value.archived
              ? Effect.flatMap(Effect.orDie(store.running(value.session)), (running) =>
                  Effect.forEach(running, stop, { concurrency: "unbounded", discard: true }),
                )
              : Effect.void,
            value,
          ),
        { stage: "extend", timeout: archiveWait },
      );
      yield* Hooks.on(
        KernelApi.hooks.started,
        () =>
          Effect.asVoid(
            Effect.forkIn(
              Effect.andThen(
                resendAll,
                Effect.forever(Effect.andThen(Queue.take(resends), resendAll)),
              ),
              scope,
            ),
          ),
        { stage: "extend" },
      );
      yield* Hooks.on(
        ToolsApi.hooks.expose,
        (exposed) => Effect.succeed({ ...exposed, groups: [...exposed.groups, jobsGroup] }),
        {
          stage: "extend",
        },
      );
      return {
        start: {
          run: ({ id, session, title, cancel }, call) =>
            Effect.gen(function* () {
              const duplicate = Effect.map(Effect.orDie(store.find(id)), (job) =>
                job === undefined ? undefined : ({ _tag: "Duplicate", job } as const),
              );
              const catalog = yield* Kernel.catalog;
              if (!catalog.some(({ name, plugin }) => name === cancel && plugin === call.by))
                return (
                  (yield* duplicate) ??
                  (yield* ActionFailed.failed(startText.notOwnCancel(call.by, cancel)))
                );
              const started = yield* Clock.currentTimeMillis;
              const job = { id, session, owner: call.by, title, cancel, started } as const;
              if (yield* Effect.orDie(store.insert({ ...job, state: "running", ended: null })))
                return { _tag: "Started" } as const;
              return (yield* duplicate) ?? (yield* Effect.die("a job vanished after its insert"));
            }),
        },
        finish: {
          run: ({ id, state, report }, call) =>
            Effect.gen(function* () {
              const at = yield* Clock.currentTimeMillis;
              const ended = yield* Effect.orDie(store.end(id, { state, report, at }, call.by));
              if (ended !== undefined) {
                yield* deliver(ended);
                return { _tag: "Finished" } as const;
              }
              const job = yield* Effect.orDie(store.find(id));
              if (job === undefined) return yield* ActionFailed.failed(finishText.unknown(id));
              if (job.owner !== call.by) return { _tag: "NotOwner", owner: job.owner } as const;
              if (job.state === "running")
                return yield* Effect.die("the owner's running job did not end");
              return { _tag: "AlreadyEnded", state: job.state } as const;
            }).pipe(Effect.uninterruptible),
        },
        list: {
          run: ({ session }) =>
            Effect.gen(function* () {
              const { running, ended, endedCount } = yield* Effect.orDie(
                store.list(session, endedShown),
              );
              const now = yield* Clock.currentTimeMillis;
              const shown = [...running, ...ended];
              const older = endedCount - ended.length;
              return { jobs: shown, older, text: listText(shown, older, now) };
            }),
        },
        pending: {
          run: ({ session }) => Effect.map(store.pending(session), Stream.orDie),
        },
        wait: {
          timeout: ({ timeout = maxWait }) => Duration.seconds(timeout + 10),
          run: ({ timeout = maxWait, session }) =>
            Effect.gen(function* () {
              const running = (yield* Effect.orDie(store.running(session))).length > 0;
              const answer = yield* Actions.call(LoopApi.actions["await-input"], {
                session,
                timeout: running ? timeout : idleWait,
              });
              switch (answer._tag) {
                case "Arrived":
                  return { woke: "input", text: waitText.arrived } as const;
                case "NoSession":
                  return yield* ActionFailed.failed(waitText.noSession(session));
                case "TimedOut":
                  return running
                    ? ({ woke: "timeout", text: waitText.timedOut(timeout) } as const)
                    : yield* ActionFailed.failed(waitText.nothing);
              }
            }),
        },
        cancel: {
          run: ({ job: id, session }) =>
            Effect.gen(function* () {
              const job = yield* Effect.orDie(store.find(id));
              if (job === undefined || job.session !== session)
                return yield* ActionFailed.failed(cancelText.unknown(id));
              if (job.state !== "running") return yield* ActionFailed.failed(cancelText.over(job));
              yield* stop(job);
              const now = (yield* Effect.orDie(store.find(id))) ?? job;
              return {
                job: now,
                text: now.state === "running" ? cancelText.asked(now) : cancelText.ended(now),
              };
            }),
        },
      };
    }),
});

export default jobs;
