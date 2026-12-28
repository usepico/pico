import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import { ActionFailed, Actions, Hooks, KernelApi, Paths, Plugin } from "@usepico/kernel-api";
import { type EndState, JobId, JobsApi } from "@usepico/jobs/api";
import { InputId, LoopApi } from "@usepico/loop/api";
import { ModelsApi } from "@usepico/models/api";
import { Seq, SessionId, TranscriptApi } from "@usepico/transcript/api";
import { newUlid } from "@usepico/ulid";
import { SessionsApi } from "./api.ts";
import { archiving } from "./archive.ts";
import { childPairs } from "./children.ts";
import { isDirectory } from "./cwd.ts";
import { sessionLocks } from "./locks.ts";
import { archivedAt, marksAfter, parentLives, questionOf, wroteInput } from "./marks.ts";
import {
  archivedReport,
  deletedReport,
  deletingReport,
  fromParent,
  reportText,
  spawnText,
  subAgentPart,
} from "./model-text.ts";
import { endStateOf, periods } from "./periods.ts";
import { childRows } from "./rows.ts";
import { settling } from "./settled.ts";
import { type Child, type Open, openStore } from "./store.ts";

const subAgentPriority = 110;

const isRunMark = (kind: string) => kind === "run-start" || kind === "run-end";

export const sessions = Plugin.define(SessionsApi, {
  requires: [LoopApi, JobsApi, ModelsApi, TranscriptApi],
  setup: () =>
    Effect.gen(function* () {
      const scope = yield* Scope.Scope;
      const store = yield* openStore(yield* Paths.data);
      const children = new Set((yield* Effect.orDie(store.children)).map(({ child }) => child));
      const rows = childRows(store, children);
      const locked = sessionLocks();
      const freshJob = Effect.map(newUlid, (id) => JobId.make(id));
      const startJob = (parent: SessionId, { child, job }: Open) =>
        Actions.call(JobsApi.actions.start, {
          id: job,
          session: parent,
          title: child,
          cancel: SessionsApi.actions.cancel.name,
        });
      const finish = (job: JobId, state: EndState, report: string) =>
        Actions.call(JobsApi.actions.finish, { id: job, state, report });
      const cancelled = (parent: SessionId, child: SessionId, report: string) =>
        Effect.gen(function* () {
          const open = yield* Effect.orDie(store.open(child));
          if (open === undefined) return;
          if (open.prompt !== null && !(yield* parentLives(parent))) return;
          yield* startJob(parent, open);
          yield* finish(open.job, "cancelled", report);
        });
      const gone = ({ parent, child }: Child) => cancelled(parent, child, deletedReport(child));
      const sendTo = (parent: SessionId, child: SessionId, id: InputId, prompt: string) =>
        Effect.gen(function* () {
          const answer = yield* Actions.call(LoopApi.actions.send, {
            session: child,
            id,
            text: fromParent(prompt),
          });
          if (answer._tag === "NoSession") {
            yield* cancelled(parent, child, deletingReport(child));
            return false;
          }
          if ((yield* archivedAt(parent)) !== undefined)
            yield* Actions.call(LoopApi.actions.archive, {
              session: child,
              archived: true,
              unchangedSince: answer.seq,
            });
          return true;
        });
      const deliver = (parent: SessionId, open: Open, prompt: string) =>
        Effect.gen(function* () {
          yield* startJob(parent, open);
          if (!(yield* sendTo(parent, open.child, InputId.make(open.job), prompt))) return false;
          yield* Effect.orDie(store.delivered(open.job));
          return true;
        });
      const dropped = (parent: SessionId, open: Open, after: Seq) =>
        Effect.gen(function* () {
          if (yield* wroteInput(open.child, open.job, after)) return false;
          const parentArchived = yield* archivedAt(parent);
          const by =
            parentArchived !== undefined
              ? "parent"
              : (yield* archivedAt(open.child)) !== undefined
                ? "child"
                : undefined;
          if (by === undefined) return false;
          yield* startJob(parent, open);
          yield* finish(open.job, "cancelled", archivedReport(open.child, by));
          yield* Effect.orDie(store.dropOpen(open.job));
          if (parentArchived !== undefined)
            yield* Actions.call(LoopApi.actions.archive, {
              session: open.child,
              archived: true,
              unchangedSince: parentArchived,
            });
          return true;
        });
      const reconcile = (child: SessionId) =>
        Effect.gen(function* () {
          const row = yield* rows.rowOf(child, gone);
          if (row === undefined) return false;
          const pending = yield* Effect.orDie(store.open(child));
          if (pending?.prompt != null && !(yield* parentLives(row.parent))) return false;
          if (
            pending !== undefined &&
            pending.prompt !== null &&
            !(yield* dropped(row.parent, pending, row.reported)) &&
            !(yield* deliver(row.parent, pending, pending.prompt))
          )
            return false;
          const { closed, open } = periods(yield* marksAfter(child, row.reported));
          const waiting = (yield* questionOf(child)) !== undefined;
          for (const period of closed) {
            const job = yield* Effect.orDie(store.ensureOpen(child, yield* freshJob, null));
            yield* startJob(row.parent, job);
            yield* finish(job.job, endStateOf(period.end), reportText(child, period.runs, waiting));
            yield* Effect.orDie(store.reported(child, period.settled));
          }
          if (open)
            yield* startJob(
              row.parent,
              yield* Effect.orDie(store.ensureOpen(child, yield* freshJob, null)),
            );
          return true;
        });
      const abandoned = (child: SessionId) =>
        Effect.gen(function* () {
          const row = yield* Effect.orDie(store.child(child));
          const open = yield* Effect.orDie(store.open(child));
          return row !== undefined && open?.prompt != null && !(yield* parentLives(row.parent));
        });
      const { deleteChild } = yield* archiving({
        childrenOf: rows.childrenOf,
        forgetDeleted: (child) =>
          locked(child)(
            Effect.gen(function* () {
              const row = yield* Effect.orDie(store.child(child));
              if (row !== undefined) yield* gone(row);
              yield* rows.forget(child);
            }),
          ),
        leaving: (session) =>
          locked(session)(Effect.andThen(reconcile(session), rows.deleting(session))),
      });
      const reap = (child: SessionId) =>
        Effect.flatMap(abandoned(child), (orphan) => (orphan ? deleteChild(child) : Effect.void));
      const reconciled = (child: SessionId) =>
        Effect.andThen(locked(child)(reconcile(child)), reap(child)).pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning(
              "pico/sessions could not report a child session's runs; it tries again at the child's next run start or end, or when it next starts",
              cause,
            ),
          ),
          Effect.annotateLogs({ child }),
        );
      const watch = Effect.scoped(
        Effect.gen(function* () {
          const committed = yield* Actions.subscribe(TranscriptApi.actions.tail, {});
          yield* Effect.forEach([...children], reconciled, { discard: true });
          yield* Stream.runForEach(committed, ({ session, kind }) =>
            isRunMark(kind) && children.has(session) ? reconciled(session) : Effect.void,
          );
        }),
      ).pipe(
        Effect.tapError((error) =>
          Effect.logWarning(
            "pico/sessions stopped watching child sessions; it starts again in a second",
            error,
          ),
        ),
        Effect.retry(Schedule.spaced(Duration.seconds(1))),
      );
      yield* Hooks.on(KernelApi.hooks.started, () => Effect.asVoid(Effect.forkIn(watch, scope)), {
        stage: "extend",
      });
      yield* Hooks.on(
        LoopApi.hooks.request,
        (request) =>
          Effect.map(rows.isChild(request.session), (child) =>
            child
              ? {
                  ...request,
                  system: [...request.system, { priority: subAgentPriority, text: subAgentPart }],
                }
              : request,
          ),
        { stage: "extend" },
      );
      return {
        spawn: {
          run: ({ prompt, cwd, session: parent, id, model }) =>
            Effect.gen(function* () {
              if (!(yield* isDirectory(cwd))) return { _tag: "CwdNotFound", cwd } as const;
              const parentModel = yield* Actions.call(LoopApi.actions.model, { session: parent });
              if (!("model" in parentModel))
                return yield* ActionFailed.failed(spawnText.noParent(parent));
              const chosen = model ?? parentModel.model;
              yield* Actions.call(ModelsApi.actions.check, { model: chosen });
              const child = id ?? SessionId.make(yield* newUlid);
              const spawned = yield* locked(child)(
                Effect.gen(function* () {
                  if (
                    (yield* Actions.call(TranscriptApi.actions.session, { session: child })) !==
                    null
                  )
                    return { _tag: "Exists", session: child } as const;
                  if (yield* Actions.call(TranscriptApi.actions["was-deleted"], { session: child }))
                    return { _tag: "Deleted", session: child } as const;
                  yield* Hooks.run(
                    SessionsApi.hooks.spawned,
                    { parent, child },
                    { plugins: "all" },
                  ).pipe(
                    Effect.catchTag("HookFailed", (failed) => ActionFailed.failed(failed.message)),
                  );
                  if (!(yield* parentLives(parent)))
                    return yield* ActionFailed.failed(spawnText.noParent(parent));
                  const created = yield* Actions.call(LoopApi.actions.create, {
                    id: child,
                    cwd,
                    model: chosen,
                  });
                  if (created._tag === "Exists") return { _tag: "Exists", session: child } as const;
                  if (created._tag === "Deleted")
                    return { _tag: "Deleted", session: child } as const;
                  const root = (yield* Effect.orDie(store.child(parent)))?.root ?? parent;
                  const job = yield* freshJob;
                  yield* Effect.orDie(
                    store.spawned({ child, parent, root, reported: Seq.make(0) }, job, prompt),
                  );
                  children.add(child);
                  if (!(yield* parentLives(parent))) return { _tag: "Orphaned" } as const;
                  const open = { child, job, prompt };
                  if (!(yield* dropped(parent, open, Seq.make(0))))
                    yield* deliver(parent, open, prompt);
                  return { _tag: "Spawned", session: child } as const;
                }),
              );
              if (spawned._tag !== "Orphaned") return spawned;
              yield* deleteChild(child);
              return yield* ActionFailed.failed(spawnText.noParent(parent));
            }),
        },
        send: {
          run: ({ child: id, prompt, session }) =>
            Effect.gen(function* () {
              const row = yield* rows.rowOf(id, gone);
              if (row?.parent !== session) return { _tag: "NotYourChild", child: id } as const;
              const { child } = row;
              const sent = yield* locked(child)(
                Effect.gen(function* () {
                  if (!(yield* reconcile(child))) return false;
                  const fresh = yield* freshJob;
                  const open = yield* Effect.orDie(store.ensureOpen(child, fresh, prompt));
                  return open.job === fresh
                    ? yield* deliver(session, open, prompt)
                    : yield* sendTo(session, child, InputId.make(yield* newUlid), prompt);
                }),
              );
              return sent ? ({ _tag: "Sent" } as const) : ({ _tag: "Deleted", child } as const);
            }),
        },
        children: { run: () => childPairs(store) },
        parent: {
          run: ({ session }) =>
            Effect.flatMap(rows.isChild(session), (child) =>
              child
                ? Effect.map(Effect.orDie(store.child(session)), (row) => row?.parent ?? null)
                : Effect.succeed(null),
            ),
        },
        settled: {
          timeout: ({ timeout }) => Duration.seconds(timeout + 5),
          run: settling({
            store,
            childrenOf: rows.childrenOf,
            reportRuns: (child) => locked(child)(reconcile(child)),
          }),
        },
        cancel: {
          run: ({ job }) =>
            Effect.gen(function* () {
              const open = yield* Effect.orDie(store.byJob(job));
              if (open === undefined) return null;
              yield* locked(open.child)(
                Effect.gen(function* () {
                  if (!(yield* reconcile(open.child))) return;
                  if ((yield* Effect.orDie(store.byJob(job))) === undefined) return;
                  yield* Actions.call(LoopApi.actions.interrupt, { session: open.child });
                  yield* reconcile(open.child);
                }),
              );
              return null;
            }),
        },
      };
    }),
});

export default sessions;
