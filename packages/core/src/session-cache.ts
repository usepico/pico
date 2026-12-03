import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as RcMap from "effect/RcMap";
import * as Ref from "effect/Ref";
import type { Seq, SessionId } from "@pico/plugin-api";
import type { Built, contextBuilder } from "./session-context.ts";
import type { Store } from "./store.ts";

const idleTimeToLive = Duration.minutes(5);

interface CachedSession {
  readonly built: Built;
  readonly lastUsed: number;
}

export const sessionCache = (
  store: Store["Service"],
  builder: Effect.Effect<ReturnType<typeof contextBuilder>>,
) =>
  Effect.gen(function* () {
    // RcMap.get and getOption restart the idle time on release, so cached reads values from here.
    const loaded = new Map<SessionId, Ref.Ref<CachedSession>>();
    const cache = yield* RcMap.make({
      lookup: (session: SessionId) =>
        Effect.gen(function* () {
          const built = yield* Effect.flatMap(builder, ({ load }) => load(session));
          const cell = yield* Ref.make({ built, lastUsed: yield* Clock.currentTimeMillis });
          loaded.set(session, cell);
          yield* Effect.addFinalizer(() =>
            Effect.sync(() => loaded.get(session) === cell && loaded.delete(session)),
          );
          return cell;
        }),
      idleTimeToLive,
    });

    const advance = (session: SessionId, cell: Ref.Ref<CachedSession>, through?: Seq) =>
      Effect.gen(function* () {
        const { apply } = yield* builder;
        const { built } = yield* Ref.get(cell);
        const unapplied = yield* store.read(session, { after: built.lastSeq });
        const due =
          through === undefined ? unapplied : unapplied.filter(({ seq }) => seq <= through);
        const before = yield* Effect.reduce(due.slice(0, -1), () => built, apply);
        const last = due.at(-1);
        const applied = last === undefined ? before : yield* apply(before, last);
        yield* Ref.update(cell, (cached) => ({ ...cached, built: applied }));
        return { before, applied };
      });

    const use = <A, E, R>(
      session: SessionId,
      body: (held: {
        readonly built: Built;
        readonly through: (seq: Seq) => ReturnType<typeof advance>;
      }) => Effect.Effect<A, E, R>,
    ) =>
      Effect.scoped(
        Effect.gen(function* () {
          const cell = yield* RcMap.get(cache, session).pipe(
            // RcMap keeps a failed lookup for its idle time and returns that failure to later gets.
            Effect.onError(() => RcMap.invalidate(cache, session)),
          );
          yield* Effect.addFinalizer(() =>
            Effect.flatMap(Clock.currentTimeMillis, (lastUsed) =>
              Ref.update(cell, (cached) => ({ ...cached, lastUsed })),
            ),
          );
          const { applied } = yield* advance(session, cell);
          return yield* body({ built: applied, through: (seq) => advance(session, cell, seq) });
        }),
      );

    const cached = Effect.flatMap(RcMap.keys(cache), (ids) =>
      Effect.forEach(
        Array.from(ids).flatMap((id) => {
          const cell = loaded.get(id);
          return cell === undefined ? [] : [{ id, cell }];
        }),
        ({ id, cell }) => Effect.map(Ref.get(cell), ({ lastUsed }) => ({ id, lastUsed })),
      ),
    );

    const evict = (ids: ReadonlyArray<SessionId>) =>
      Effect.forEach(ids, (id) => RcMap.invalidate(cache, id), { discard: true });

    return { use, cached, evict };
  });
