import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as BunPath from "@effect/platform-bun/BunPath";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schedule from "effect/Schedule";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import { ActionFailed, Actions, Hooks, KernelApi, Paths, Plugin } from "@usepico/kernel-api";
import { type EndState, JobId, JobsApi } from "@usepico/jobs/api";
import { InputId, LoopApi, type RunEnd } from "@usepico/loop/api";
import { ProfilesApi } from "@usepico/profiles/api";
import { type ExposedTool, type ToolGroup, ToolsApi } from "@usepico/tools/api";
import { Seq, SessionId, TranscriptApi } from "@usepico/transcript/api";
import { SessionsApi } from "./api.ts";
import { marksAfter } from "./marks.ts";
import {
  deletedReport,
  groupDescription,
  reportText,
  sendText,
  spawnText,
  subAgentPart,
} from "./model-text.ts";
import { periods } from "./periods.ts";
import { type Open, openStore } from "./store.ts";
import { newUlid } from "./ulid.ts";

const subAgentPriority = 110;

const tool = (name: string, action: "spawn" | "send"): ExposedTool => ({
  tool: name,
  action: SessionsApi.actions[action].name,
  mode: "eager",
  context: ["session"],
  text: "text",
});

const sessionsGroup: ToolGroup = {
  group: "sessions",
  description: groupDescription,
  tools: [tool("session_spawn", "spawn"), tool("session_send", "send")],
};

const stateOf = (end: RunEnd): EndState => {
  switch (end._tag) {
    case "Done":
      return "done";
    case "Failed":
      return "failed";
    case "Interrupted":
      return "cancelled";
  }
};

const isDirectory = (cwd: string) =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    if (!path.isAbsolute(cwd)) return false;
    const fs = yield* FileSystem.FileSystem;
    return yield* fs.stat(cwd).pipe(
      Effect.map(({ type }) => type === "Directory"),
      Effect.orElseSucceed(() => false),
    );
  }).pipe(Effect.provide([BunFileSystem.layer, BunPath.layer]));

const isRunMark = (kind: string) => kind === "run-start" || kind === "run-end";

export const sessions = Plugin.define(SessionsApi, {
  requires: [LoopApi, JobsApi, TranscriptApi],
  setup: () =>
    Effect.gen(function* () {
      const scope = yield* Scope.Scope;
      const store = yield* openStore(yield* Paths.data);
      const children = new Set((yield* Effect.orDie(store.children)).map(({ child }) => child));
      const locks = new Map<SessionId, Semaphore.Semaphore>();
      const locked =
        (child: SessionId) =>
        <A, E, R>(effect: Effect.Effect<A, E, R>) =>
          Effect.suspend(() => {
            const lock = locks.get(child) ?? Semaphore.makeUnsafe(1);
            locks.set(child, lock);
            return lock.withPermit(effect);
          });
      const freshJob = Effect.map(newUlid, (id) => JobId.make(id));
      const startJob = (parent: SessionId, { child, job }: Open) =>
        Actions.call(JobsApi.actions.start, {
          id: job,
          session: parent,
          title: child,
          cancel: SessionsApi.actions.cancel.name,
        });
      const hasInput = (child: SessionId) =>
        Effect.map(
          Actions.call(TranscriptApi.actions.read, {
            session: child,
            where: { _tag: "In", field: "kind", values: ["input"] },
            limit: 1,
          }),
          ({ entries }) => entries.length > 0,
        );
      const finish = (job: JobId, state: EndState, report: string) =>
        Actions.call(JobsApi.actions.finish, { id: job, state, report });
      const deleted = (parent: SessionId, child: SessionId) =>
        Effect.gen(function* () {
          const open = yield* Effect.orDie(store.open(child));
          if (open === undefined) return;
          yield* startJob(parent, open);
          yield* finish(open.job, "cancelled", deletedReport(child));
        });
      const exists = (child: SessionId) =>
        Effect.map(
          Actions.call(TranscriptApi.actions.session, { session: child }),
          (session) => session !== null,
        );
      const notified = (parent: SessionId, child: SessionId, id: InputId, prompt: string) =>
        Effect.gen(function* () {
          const answer = yield* Actions.call(LoopApi.actions.notify, {
            session: child,
            id,
            text: prompt,
          });
          if (answer._tag !== "NoSession") return true;
          yield* deleted(parent, child);
          return false;
        });
      const deliver = (parent: SessionId, open: Open, prompt: string) =>
        Effect.gen(function* () {
          if (!(yield* hasInput(open.child)))
            yield* Hooks.run(SessionsApi.hooks.spawned, { parent, child: open.child });
          yield* startJob(parent, open);
          if (!(yield* notified(parent, open.child, InputId.make(open.job), prompt))) return false;
          yield* Effect.orDie(store.delivered(open.job));
          return true;
        });
      const reconcile = (child: SessionId) =>
        Effect.gen(function* () {
          const row = yield* Effect.orDie(store.child(child));
          if (row === undefined) return false;
          if (!(yield* exists(child))) {
            yield* deleted(row.parent, child);
            return false;
          }
          const pending = yield* Effect.orDie(store.open(child));
          if (pending !== undefined && pending.prompt !== null)
            if (!(yield* deliver(row.parent, pending, pending.prompt))) return false;
          const { closed, open } = periods(yield* marksAfter(child, row.reported));
          for (const period of closed) {
            const job = yield* Effect.orDie(store.ensureOpen(child, yield* freshJob, null));
            yield* startJob(row.parent, job);
            yield* finish(job.job, stateOf(period.end), reportText(child, period.runs));
            yield* Effect.orDie(store.reported(child, period.settled));
          }
          if (open)
            yield* startJob(
              row.parent,
              yield* Effect.orDie(store.ensureOpen(child, yield* freshJob, null)),
            );
          return true;
        });
      const reconciled = (child: SessionId) =>
        locked(child)(reconcile(child)).pipe(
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
        ToolsApi.hooks.expose,
        (exposed) => Effect.succeed({ ...exposed, groups: [...exposed.groups, sessionsGroup] }),
        { stage: "extend" },
      );
      yield* Hooks.on(
        LoopApi.hooks.request,
        (request) =>
          Effect.succeed(
            children.has(request.session)
              ? {
                  ...request,
                  system: [...request.system, { priority: subAgentPriority, text: subAgentPart }],
                }
              : request,
          ),
        { stage: "extend" },
      );
      const profiled = (parent: SessionId, child: SessionId, profile: string | undefined) =>
        Effect.gen(function* () {
          const assign = yield* Actions.find(ProfilesApi.actions.assign);
          const given =
            profile === undefined
              ? yield* Effect.flatMap(Actions.find(ProfilesApi.actions.of), (of) =>
                  Option.isNone(of) ? Effect.succeed(null) : of.value({ session: parent }),
                )
              : profile;
          if (given === null) return undefined;
          if (Option.isNone(assign))
            return profile === undefined
              ? undefined
              : ({ _tag: "ProfilesOff", text: spawnText.profilesOff(given) } as const);
          const answer = yield* assign.value({ session: child, profile: given });
          return answer._tag === "Assigned"
            ? undefined
            : ({
                ...answer,
                text: spawnText.profileNotFound(answer.profile, answer.known),
              } as const);
        });
      return {
        spawn: {
          run: ({ prompt, cwd, profile, session: parent }) =>
            Effect.gen(function* () {
              if (!(yield* isDirectory(cwd)))
                return { _tag: "CwdNotFound", cwd, text: spawnText.cwdNotFound(cwd) } as const;
              const parentModel = yield* Actions.call(LoopApi.actions.model, { session: parent });
              if (!("model" in parentModel))
                return yield* ActionFailed.failed(spawnText.noParent(parent));
              const child = SessionId.make(yield* newUlid);
              const refused = yield* profiled(parent, child, profile);
              if (refused !== undefined) return refused;
              yield* Actions.call(LoopApi.actions.create, {
                id: child,
                cwd,
                model: parentModel.model,
              });
              const root = (yield* Effect.orDie(store.child(parent)))?.root ?? parent;
              const job = yield* freshJob;
              yield* locked(child)(
                Effect.gen(function* () {
                  yield* Effect.orDie(
                    store.spawned({ child, parent, root, reported: Seq.make(0) }, job, prompt),
                  );
                  children.add(child);
                  yield* deliver(parent, { child, job, prompt }, prompt);
                }),
              );
              return {
                _tag: "Spawned",
                session: child,
                job,
                text: spawnText.started(child),
              } as const;
            }),
        },
        send: {
          run: ({ child, prompt, session }) =>
            Effect.gen(function* () {
              const row = yield* Effect.orDie(store.child(child));
              if (row?.parent !== session)
                return { _tag: "NotYourChild", child, text: sendText.notYourChild(child) } as const;
              const job = yield* locked(child)(
                Effect.gen(function* () {
                  if (!(yield* reconcile(child))) return undefined;
                  const fresh = yield* freshJob;
                  const open = yield* Effect.orDie(store.ensureOpen(child, fresh, prompt));
                  const sent =
                    open.job === fresh
                      ? yield* deliver(session, open, prompt)
                      : yield* notified(session, child, InputId.make(yield* newUlid), prompt);
                  return sent ? open.job : undefined;
                }),
              );
              return job === undefined
                ? ({ _tag: "Deleted", child, text: sendText.deleted(child) } as const)
                : ({ _tag: "Sent", job, text: sendText.sent(child) } as const);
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
