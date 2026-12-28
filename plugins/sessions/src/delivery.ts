import * as Effect from "effect/Effect";
import { Actions } from "@usepico/kernel-api";
import { type EndState, type JobId, JobsApi } from "@usepico/jobs/api";
import { InputId, LoopApi } from "@usepico/loop/api";
import type { Seq, SessionId } from "@usepico/transcript/api";
import { SessionsApi } from "./api.ts";
import { archivedAt, parentLives, wroteInput } from "./marks.ts";
import { archivedReport, deletedReport, deletingReport, fromParent } from "./model-text.ts";
import type { Child, Open, Store } from "./store.ts";

export const delivery = (store: Store) => {
  const startJob = (parent: SessionId, { child, job }: Open) =>
    Actions.call(JobsApi.actions.start, {
      id: job,
      session: parent,
      title: child,
      cancel: SessionsApi.actions.cancel.name,
    });
  const finish = (job: JobId, state: EndState, report: string) =>
    Actions.call(JobsApi.actions.finish, { id: job, state, report });
  const orphaned = (parent: SessionId, { prompt }: Open) =>
    prompt === null ? Effect.succeed(false) : Effect.map(parentLives(parent), (lives) => !lives);
  const cancelled = (parent: SessionId, child: SessionId, report: string) =>
    Effect.gen(function* () {
      const open = yield* Effect.orDie(store.open(child));
      if (open === undefined) return;
      if (yield* orphaned(parent, open)) {
        const { jobs } = yield* Actions.call(JobsApi.actions.list, { session: parent });
        if (!jobs.some(({ id, state }) => id === open.job && state === "running")) return;
      } else yield* startJob(parent, open);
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
  return { startJob, finish, gone, sendTo, deliver, dropped, orphaned };
};
