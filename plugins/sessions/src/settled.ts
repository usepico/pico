import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { type ActionFailed, Actions, type HandlerServices, type Uses } from "@usepico/kernel-api";
import { JobsApi } from "@usepico/jobs/api";
import type { LoopApi } from "@usepico/loop/api";
import { type Seq, type SessionId, TranscriptApi } from "@usepico/transcript/api";
import type { SessionsApi } from "./api.ts";
import {
  archivedByParentAfter,
  holdsReport,
  marksAfter,
  newestArchive,
  newestRunMark,
  questionOf,
} from "./marks.ts";
import { periods } from "./periods.ts";
import type { Store } from "./store.ts";

type Services =
  | HandlerServices
  | Uses<typeof LoopApi.name>
  | Uses<typeof JobsApi.name>
  | Uses<typeof TranscriptApi.name>;

interface Family {
  readonly store: Store;
  readonly childrenOf: (
    parent: SessionId,
  ) => Effect.Effect<ReadonlyArray<SessionId>, ActionFailed, Services>;
  readonly reportRuns: (child: SessionId) => Effect.Effect<unknown, ActionFailed, Services>;
}

type Work = "none" | "going on" | "cut short";

const pendingOf = (session: SessionId) => Actions.subscribe(JobsApi.actions.pending, { session });

const hasPending = (session: SessionId) =>
  Effect.scoped(
    Effect.map(
      Effect.flatMap(pendingOf(session), Stream.runHead),
      Option.exists((jobs) => jobs.length > 0),
    ),
  );

const isEnd = (kind: string) => kind === "run-end" || kind === "archive";

const changesOf = (family: ReadonlyArray<SessionId>) =>
  Stream.unwrap(
    Effect.gen(function* () {
      const committed = yield* Actions.subscribe(TranscriptApi.actions.tail, {});
      const listed = yield* Actions.subscribe(TranscriptApi.actions.sessions, {});
      const pending = yield* Effect.forEach(family, pendingOf);
      const ends = Stream.filter(
        committed,
        ({ session, kind }) => isEnd(kind) && family.includes(session),
      );
      return Stream.mergeAll<unknown, ActionFailed, never>([ends, listed, ...pending], {
        concurrency: "unbounded",
      });
    }),
  );

export const settling = ({ store, childrenOf, reportRuns }: Family) => {
  const workOf = (session: SessionId, ended: Seq): Effect.Effect<Work, ActionFailed, Services> =>
    Effect.gen(function* () {
      const found = new Set<Work>();
      for (const child of yield* childrenOf(session)) {
        found.add(yield* workOfChild(child, ended));
        yield* reportRuns(child);
      }
      if (found.has("going on") || (yield* hasPending(session)))
        return (yield* newestArchive(session))?.archived === true ? "cut short" : "going on";
      return found.has("cut short") || (yield* holdsReport(session, ended)) ? "cut short" : "none";
    });
  const workOfChild = (child: SessionId, parentEnded: Seq) =>
    Effect.gen(function* () {
      const last = yield* newestRunMark(child);
      if (
        last === undefined ||
        last.end?._tag === "Interrupted" ||
        (yield* questionOf(child)) !== undefined
      )
        return "none";
      if (last.end === undefined) return "going on";
      const work = yield* workOf(child, last.seq);
      if (work !== "cut short") return work;
      return (yield* archivedByParentAfter(child, last.seq, parentEnded)) ? "cut short" : "none";
    });
  const look = (session: SessionId, after: Seq) =>
    Effect.gen(function* () {
      const exists = yield* Actions.call(TranscriptApi.actions.session, { session });
      if (exists === null || (yield* newestArchive(session))?.deleting === true)
        return { _tag: "NoSession" } as const;
      const { closed, open } = periods(yield* marksAfter(session, after));
      const asked = yield* questionOf(session);
      if (asked !== undefined)
        return {
          _tag: "Settled",
          end: { _tag: "WaitingForUser" },
          reply: closed.flatMap(({ runs }) => runs).find(({ seq }) => seq === asked)?.reply ?? null,
        } as const;
      const last = closed.at(-1);
      if (open || last === undefined) return undefined;
      const { end, runs, settled } = last;
      const answer = { _tag: "Settled", end, reply: runs.at(-1)?.reply ?? null } as const;
      if (end._tag === "Interrupted") return answer;
      const work = yield* workOf(session, settled);
      if (work === "going on" || (yield* newestRunMark(session))?.seq !== settled) return undefined;
      return work === "cut short" ? ({ _tag: "Archived" } as const) : answer;
    });
  return ({ session, after, timeout }: typeof SessionsApi.actions.settled.input.Type) =>
    Stream.unwrap(
      Effect.map(store.changed, (changed) =>
        Stream.concat(Stream.succeed(undefined), Stream.fromQueue(changed)),
      ),
    ).pipe(
      Stream.mapEffect(() => Effect.orDie(store.family(session))),
      Stream.changes,
      Stream.switchMap(changesOf),
      Stream.buffer({ capacity: 1, strategy: "sliding" }),
      Stream.mapEffect(() => look(session, after)),
      Stream.filter((answer) => answer !== undefined),
      Stream.runHead,
      Effect.timeoutOption(Duration.seconds(timeout)),
      Effect.map((answered) =>
        Option.getOrElse(Option.flatten(answered), () => ({ _tag: "TimedOut" }) as const),
      ),
    );
};
