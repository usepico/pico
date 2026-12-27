import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as PubSub from "effect/PubSub";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import { Actions, Hooks, KernelApi, Paths, Plugin } from "@usepico/kernel-api";
import { Archive, LoopApi } from "@usepico/loop/api";
import { Seq, type SessionId, TranscriptApi } from "@usepico/transcript/api";
import { UnreadApi } from "./api.ts";
import { readThrough, sharedLists } from "./list.ts";
import { openStore } from "./store.ts";

const decodeArchive = Schema.decodeUnknownEffect(Archive);

// The session's newest seq, or null when it has no entries, as a session that does not exist, or a delete of it
// has begun.
const newestOf = (session: SessionId) =>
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
    const deleting =
      mark !== undefined && (yield* Effect.orDie(decodeArchive(mark.data))).deleting === true;
    return deleting ? null : last;
  });

export const unread = Plugin.define(UnreadApi, {
  requires: [KernelApi, LoopApi, TranscriptApi],
  setup: () =>
    Effect.gen(function* () {
      const scope = yield* Scope.Scope;
      const store = yield* openStore(yield* Paths.data);
      const positions = yield* Effect.orDie(store.positions);
      const changed = yield* PubSub.unbounded<void>();
      const writes = yield* Semaphore.make(1);
      const ready = yield* Deferred.make<{
        readonly origin: Seq;
        readonly lists: Effect.Success<ReturnType<typeof sharedLists>>;
      }>();
      const findOrigin = Effect.flatMap(Actions.call(TranscriptApi.actions.head, {}), store.origin);
      const begin = (origin: Seq) =>
        Effect.gen(function* () {
          const lists = yield* Scope.provide(sharedLists(positions, origin, changed), scope);
          yield* Deferred.succeed(ready, { origin, lists });
          yield* Effect.forkIn(Stream.runDrain(lists), scope);
          yield* Effect.forkIn(
            writes.withPermit(
              Effect.gen(function* () {
                const present = (yield* Actions.call(TranscriptApi.actions.list, {})).map(
                  ({ id }) => id,
                );
                for (const gone of yield* Effect.orDie(store.keepOnly(present)))
                  positions.delete(gone);
                yield* PubSub.publish(changed, undefined);
              }),
            ),
            scope,
          );
        });
      yield* Hooks.on(
        KernelApi.hooks.started,
        () =>
          Effect.matchEffect(findOrigin, {
            onSuccess: begin,
            onFailure: () =>
              Effect.asVoid(
                Effect.forkIn(
                  findOrigin.pipe(
                    Effect.tapError((error) =>
                      Effect.logWarning(
                        "pico/unread could not read where it starts; it tries again in a second",
                        error,
                      ),
                    ),
                    Effect.retry(Schedule.spaced(Duration.seconds(1))),
                    Effect.flatMap(begin),
                  ),
                  scope,
                ),
              ),
          }),
        { stage: "init" },
      );
      yield* Hooks.on(
        LoopApi.hooks.deleted,
        (deleted) =>
          Effect.as(
            writes.withPermit(
              Effect.uninterruptible(
                Effect.gen(function* () {
                  yield* Effect.orDie(store.drop(deleted.session));
                  positions.delete(deleted.session);
                  yield* PubSub.publish(changed, undefined);
                }),
              ),
            ),
            deleted,
          ),
        { stage: "extend" },
      );
      return {
        read: {
          run: ({ session, through }) =>
            Effect.flatMap(Deferred.await(ready), ({ origin }) =>
              writes.withPermit(
                Effect.gen(function* () {
                  const newest = yield* newestOf(session);
                  if (newest === null) return { _tag: "NoSession" } as const;
                  const now = yield* Effect.orDie(
                    store.move(session, Seq.make(Math.min(through, newest))),
                  );
                  positions.set(session, now);
                  yield* PubSub.publish(changed, undefined);
                  return { _tag: "Read", through: readThrough(now, origin) } as const;
                }),
              ),
            ),
        },
        list: { run: () => Effect.map(Deferred.await(ready), ({ lists }) => lists) },
      };
    }),
});

export default unread;
