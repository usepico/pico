import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import { Actions } from "@usepico/kernel-api";
import { type Seq, type SessionId, TranscriptApi } from "@usepico/transcript/api";

interface Work {
  readonly stop: Deferred.Deferred<void>;
  readonly done: Deferred.Deferred<void>;
}

const noSession = { _tag: "NoSession" } as const;

// A session recreated after a delete keeps the id; the seq of its first entry tells the two apart.
const originOf = (session: SessionId) =>
  Effect.map(
    Actions.call(TranscriptApi.actions.read, { session, limit: 1 }),
    ({ entries }) => entries[0]?.seq,
  );

export const sessionWork = () => {
  const running = new Map<SessionId, Set<Work>>();
  const deleted = new Set<Seq>();
  const run = <A, E, R>(session: SessionId, effect: Effect.Effect<A, E, R>) =>
    Effect.acquireUseRelease(
      Effect.sync(() => {
        const work = { stop: Deferred.makeUnsafe<void>(), done: Deferred.makeUnsafe<void>() };
        const works = running.get(session) ?? new Set();
        works.add(work);
        running.set(session, works);
        return work;
      }),
      (work) =>
        Effect.raceFirst(
          Effect.flatMap(originOf(session), (origin): Effect.Effect<A | typeof noSession, E, R> =>
            origin !== undefined && deleted.has(origin) ? Effect.succeed(noSession) : effect,
          ),
          Effect.as(Deferred.await(work.stop), noSession),
        ),
      (work) =>
        Effect.andThen(
          Effect.sync(() => {
            const works = running.get(session);
            works?.delete(work);
            if (works?.size === 0) running.delete(session);
          }),
          Deferred.succeed(work.done, undefined),
        ),
    );
  const stop = (session: SessionId) =>
    Effect.gen(function* () {
      const origin = yield* originOf(session);
      if (origin !== undefined) deleted.add(origin);
      const works = [...(running.get(session) ?? [])];
      for (const work of works) yield* Deferred.succeed(work.stop, undefined);
      for (const work of works) yield* Deferred.await(work.done);
    });
  return { run, stop };
};
