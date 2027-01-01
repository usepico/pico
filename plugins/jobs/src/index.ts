import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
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
import { Archive, LoopApi } from "@usepico/loop/api";
import { type ToolDefinition, type ToolGroup, ToolsApi } from "@usepico/tools/api";
import { Seq, type SessionId, TranscriptApi } from "@usepico/transcript/api";
import { type Job, JobsApi } from "./api.ts";
import { archiveWait, cancelWait, endedShown, idleWait, maxWait } from "./limits.ts";
import {
  cancelText,
  forcedReport,
  listText,
  noticeText,
  startText,
  waitText,
} from "./model-text.ts";
import { type Ended, openStore } from "./store.ts";

const tool = (name: string, action: "list" | "wait" | "cancel"): ToolDefinition => ({
  tool: name,
  action: JobsApi.actions[action].name,
  mode: "eager",
  context: ["session"],
  outputField: "text",
});

const rerunnable = (name: string, action: "list" | "wait"): ToolDefinition => ({
  ...tool(name, action),
  resume: JobsApi.actions[action].name,
});

const jobsGroup: ToolGroup = {
  group: "jobs",
  description: "List, wait for and cancel this session's background jobs.",
  tools: [rerunnable("jobs", "list"), rerunnable("wait", "wait"), tool("cancel", "cancel")],
};

const decodeArchive = Schema.decodeUnknownEffect(Archive);

// The archive entry is read before the session: a delete that finishes between the two reads leaves
// no session, and one that marks after the first read is caught by the start's place in starts.
const lives = (session: SessionId) =>
  Effect.gen(function* () {
    const {
      entries: [mark],
      last,
    } = yield* Actions.call(TranscriptApi.actions.read, {
      session,
      where: { _tag: "In", field: "kind", values: ["archive"] },
      order: "desc",
      limit: 1,
    });
    if (mark !== undefined && (yield* Effect.orDie(decodeArchive(mark.data))).deleting === true)
      return null;
    return (yield* Actions.call(TranscriptApi.actions.session, { session })) === null
      ? null
      : (last ?? Seq.make(0));
  });

export const jobs = Plugin.define(JobsApi, {
  requires: [KernelApi, LoopApi, ToolsApi, TranscriptApi],
  setup: () =>
    Effect.gen(function* () {
      const scope = yield* Scope.Scope;
      const store = yield* openStore(yield* Paths.data);
      const send = ({ job, report }: Ended) =>
        Actions.call(LoopApi.actions.notify, {
          session: job.session,
          id: job.id,
          text: noticeText(job, report),
          start: job.start,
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
      const writes = yield* Semaphore.make(1);
      // The starts still at work. A delete of their session takes them out, so that none of them
      // records a job after it.
      const starts = new Set<{ readonly session: SessionId }>();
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
        LoopApi.hooks.deleted,
        (deleted) =>
          writes.withPermit(
            Effect.suspend(() => {
              for (const starting of starts)
                if (starting.session === deleted.session) starts.delete(starting);
              return Effect.as(Effect.orDie(store.removeSession(deleted.session)), deleted);
            }),
          ),
        { stage: "extend" },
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
      yield* Hooks.on(ToolsApi.hooks.register, (groups) => Effect.succeed([...groups, jobsGroup]), {
        stage: "extend",
      });
      return {
        start: {
          run: ({ id, session, title, cancel, start }, call) =>
            Effect.suspend(() => {
              const starting = { session };
              starts.add(starting);
              return Effect.gen(function* () {
                const noSession = { _tag: "NoSession" } as const;
                const started = { _tag: "Started" } as const;
                const newest = yield* lives(session);
                if (newest === null) return noSession;
                const duplicate = Effect.map(Effect.orDie(store.find(id)), (job) =>
                  job === undefined ? undefined : ({ _tag: "Duplicate", job } as const),
                );
                if (start > newest)
                  return (
                    (yield* duplicate) ??
                    (yield* ActionFailed.failed(startText.beyond(start, newest)))
                  );
                const catalog = yield* Kernel.catalog;
                if (!catalog.some(({ name, plugin }) => name === cancel && plugin === call.by))
                  return (
                    (yield* duplicate) ??
                    (yield* ActionFailed.failed(startText.notOwnCancel(call.by, cancel)))
                  );
                const at = yield* Clock.currentTimeMillis;
                const job = {
                  id,
                  session,
                  owner: call.by,
                  title,
                  cancel,
                  started: at,
                  start,
                } as const;
                return yield* writes.withPermit(
                  Effect.gen(function* () {
                    if (!starts.has(starting)) return noSession;
                    if (
                      yield* Effect.orDie(store.insert({ ...job, state: "running", ended: null }))
                    )
                      return started;
                    return (
                      (yield* duplicate) ?? (yield* Effect.die("a job vanished after its insert"))
                    );
                  }),
                );
              }).pipe(Effect.ensuring(Effect.sync(() => starts.delete(starting))));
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
              if (job === undefined) return { _tag: "NotFound" } as const;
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
