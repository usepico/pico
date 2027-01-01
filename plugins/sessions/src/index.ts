import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import { ActionFailed, Actions, Hooks, KernelApi, Paths, Plugin } from "@usepico/kernel-api";
import { JobId, JobsApi } from "@usepico/jobs/api";
import { InputId, LoopApi } from "@usepico/loop/api";
import { ModelsApi } from "@usepico/models/api";
import { Seq, SessionId, TranscriptApi } from "@usepico/transcript/api";
import { newUlid } from "@usepico/ulid";
import { SessionsApi } from "./api.ts";
import { archiving } from "./archive.ts";
import { attentionStream } from "./attention/attention.ts";
import { childPairs } from "./children.ts";
import { isDirectory } from "./cwd.ts";
import { delivery } from "./delivery.ts";
import { sessionLocks } from "./locks.ts";
import { marksAfter, newestBefore, newestEntry, parentLives, questionOf } from "./marks.ts";
import { reportText, spawnText, subAgentPart } from "./model-text.ts";
import { endStateOf, periods } from "./periods.ts";
import { childRows } from "./rows.ts";
import { settling } from "./settled.ts";
import { openStore } from "./store.ts";
import { giveTitle, nameFromPrompt } from "./titles.ts";

const subAgentPriority = 110;

const isRunMark = (kind: string) => kind === "run-start" || kind === "run-end";

export const sessions = Plugin.define(SessionsApi, {
  requires: [LoopApi, JobsApi, ModelsApi, TranscriptApi],
  setup: () =>
    Effect.gen(function* () {
      const scope = yield* Scope.Scope;
      const store = yield* openStore(yield* Paths.data);
      const children = new Set((yield* Effect.orDie(store.children)).map(({ child }) => child));
      const everChildren = new Set(children);
      const rows = childRows(store, children);
      const { startJob, finish, gone, sendTo, deliver, dropped, orphaned } = delivery(store);
      const locked = sessionLocks();
      const freshJob = Effect.map(newUlid, (id) => JobId.make(id));
      const reconcile = (child: SessionId) =>
        Effect.gen(function* () {
          const row = yield* rows.rowOf(child, gone);
          if (row === undefined) return false;
          const pending = yield* Effect.orDie(store.open(child));
          if (pending !== undefined && pending.prompt !== null) {
            if (row.reported === 0) yield* nameFromPrompt(child, pending.prompt);
            if (
              !(yield* dropped(row.parent, pending, row.reported)) &&
              !(yield* deliver(row.parent, pending, pending.prompt))
            )
              return false;
          }
          const { closed, open } = periods(yield* marksAfter(child, row.reported));
          const waiting = (yield* questionOf(child)) !== undefined;
          for (const period of closed) {
            const job = yield* Effect.orDie(
              store.ensureOpen(
                child,
                yield* freshJob,
                null,
                yield* newestBefore(row.parent, period.began),
              ),
            );
            if (!(yield* startJob(row.parent, job))) return false;
            yield* finish(job.job, endStateOf(period.end), reportText(child, period.runs, waiting));
            yield* Effect.orDie(store.reported(child, period.settled));
          }
          if (open !== undefined)
            return yield* startJob(
              row.parent,
              yield* Effect.orDie(
                store.ensureOpen(
                  child,
                  yield* freshJob,
                  null,
                  yield* newestBefore(row.parent, open.began),
                ),
              ),
            );
          return true;
        });
      const abandoned = (child: SessionId) =>
        Effect.gen(function* () {
          const row = yield* Effect.orDie(store.child(child));
          const open = yield* Effect.orDie(store.open(child));
          return row !== undefined && open !== undefined && (yield* orphaned(row.parent, open));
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
          run: ({ prompt, cwd, session: parent, id, model, title }) =>
            Effect.gen(function* () {
              const start = yield* newestEntry(parent);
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
                    store.spawned(
                      { child, parent, root, reported: Seq.make(0) },
                      job,
                      prompt,
                      start,
                    ),
                  );
                  children.add(child);
                  everChildren.add(child);
                  yield* giveTitle(child, title, prompt);
                  const open = { child, job, prompt, start };
                  if (
                    !(yield* dropped(parent, open, Seq.make(0))) &&
                    !(yield* deliver(parent, open, prompt)) &&
                    !(yield* parentLives(parent))
                  )
                    return { _tag: "Orphaned" } as const;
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
              const start = yield* newestEntry(session);
              const row = yield* rows.rowOf(id, gone);
              if (row?.parent !== session) return { _tag: "NotYourChild", child: id } as const;
              const { child } = row;
              const sent = yield* locked(child)(
                Effect.gen(function* () {
                  if (!(yield* reconcile(child))) return false;
                  const fresh = yield* freshJob;
                  const open = yield* Effect.orDie(store.ensureOpen(child, fresh, prompt, start));
                  return open.job === fresh
                    ? yield* deliver(session, open, prompt)
                    : yield* sendTo(session, child, InputId.make(yield* newUlid), prompt);
                }),
              );
              return sent ? ({ _tag: "Sent" } as const) : ({ _tag: "Deleted", child } as const);
            }),
        },
        child: {
          run: ({ job }) =>
            Effect.map(Effect.orDie(store.byJob(job)), (open) => open?.child ?? null),
        },
        children: { run: () => childPairs(store) },
        attention: { run: () => attentionStream((session) => everChildren.has(session)) },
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
