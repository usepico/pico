import * as Effect from "effect/Effect";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import { Actions, Hooks, KernelApi, Paths, Plugin } from "@usepico/kernel-api";
import { Archive, LoopApi } from "@usepico/loop/api";
import { type SessionId, TranscriptApi } from "@usepico/transcript/api";
import { PinsApi } from "./api.ts";
import { openStore } from "./store.ts";

const decodeArchive = Schema.decodeUnknownEffect(Archive);

// Whether the session has an entry and no delete of it has begun.
const exists = (session: SessionId) =>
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
    return last !== null && !deleting;
  });

const sameList = (a: ReadonlyArray<SessionId>, b: ReadonlyArray<SessionId>) =>
  a.length === b.length && a.every((session, at) => session === b[at]);

export const pins = Plugin.define(PinsApi, {
  requires: [KernelApi, LoopApi, TranscriptApi],
  setup: () =>
    Effect.gen(function* () {
      const scope = yield* Scope.Scope;
      const store = yield* openStore(yield* Paths.data);
      const changed = yield* PubSub.sliding<void>(1);
      const writes = yield* Semaphore.make(1);
      yield* Hooks.on(
        KernelApi.hooks.started,
        () =>
          Effect.asVoid(
            Effect.forkIn(
              writes.withPermit(
                Effect.gen(function* () {
                  const present = yield* Actions.call(TranscriptApi.actions.list, {});
                  yield* Effect.orDie(store.keepOnly(present.map(({ id }) => id)));
                  yield* PubSub.publish(changed, undefined);
                }),
              ),
              scope,
            ),
          ),
        { stage: "init" },
      );
      yield* Hooks.on(
        LoopApi.hooks.deleted,
        (deleted) =>
          Effect.as(
            writes.withPermit(
              Effect.uninterruptible(
                Effect.gen(function* () {
                  yield* Effect.orDie(store.remove(deleted.session));
                  yield* PubSub.publish(changed, undefined);
                }),
              ),
            ),
            deleted,
          ),
        { stage: "extend" },
      );
      return {
        pin: {
          run: ({ session, pinned }) =>
            writes.withPermit(
              Effect.gen(function* () {
                if (!(yield* exists(session))) return { _tag: "NoSession" } as const;
                const did = yield* Effect.orDie(
                  pinned ? store.add(session) : store.remove(session),
                );
                if (!did) return { _tag: "Unchanged" } as const;
                yield* PubSub.publish(changed, undefined);
                return { _tag: "Changed" } as const;
              }),
            ),
        },
        list: {
          run: () =>
            Effect.succeed(
              Stream.unwrap(
                Effect.gen(function* () {
                  const moves = yield* PubSub.subscribe(changed);
                  return Stream.concat(
                    Stream.fromEffect(Effect.orDie(store.list)),
                    Stream.mapEffect(Stream.fromSubscription(moves), () =>
                      Effect.orDie(store.list),
                    ),
                  ).pipe(Stream.changesWith(sameList));
                }),
              ),
            ),
        },
      };
    }),
});

export default pins;
