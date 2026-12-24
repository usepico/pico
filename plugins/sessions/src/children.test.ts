import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { Actions, Hooks, Plugin } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { type SessionId, TranscriptApi } from "@usepico/transcript/api";
import { SessionsApi } from "@usepico/sessions/api";
import {
  archive,
  asUi,
  create,
  R1,
  scriptedModels,
  spawnDirectly,
  tempDir,
} from "../test/sessions.ts";

const spawned = (parent: SessionId, cwd: string) =>
  Effect.flatMap(spawnDirectly({ prompt: "Say ok", cwd, session: parent }), (answer) =>
    answer._tag === "Spawned" ? Effect.succeed(answer.session) : Effect.die("no child"),
  );

const removed = (session: SessionId) =>
  Effect.andThen(archive(session), Actions.call(LoopApi.actions.delete, { session }));

type Pair = { readonly parent: SessionId; readonly child: SessionId };

const byChild = (pairs: ReadonlyArray<Pair>) =>
  pairs.toSorted((a, b) => (a.child < b.child ? -1 : 1));

const pairsOf = Effect.gen(function* () {
  const items = yield* Queue.unbounded<ReadonlyArray<Pair>>();
  const pairs = yield* Actions.subscribe(SessionsApi.actions.children, {});
  yield* Effect.forkScoped(Stream.runForEach(pairs, (item) => Queue.offer(items, item)));
  // @effect-diagnostics-next-line returnEffectInGen:off -- callers run the take once per item
  return Queue.take(items);
});

// test/cleanup, a deleted handler that runs after pico/sessions' and fails the first time it runs
// for the session in failOnce.ref.
const cleanup = (failOnce: { ref: SessionId | undefined }) =>
  Plugin.define(Plugin.api("test/cleanup", {}), {
    setup: () =>
      Hooks.on(
        LoopApi.hooks.deleted,
        (value) => {
          if (value.session !== failOnce.ref) return Effect.succeed(value);
          failOnce.ref = undefined;
          return Effect.fail("disk full");
        },
        { stage: "extend" },
      ),
  });

describe("children", () => {
  it.effect(
    "first delivers every parent and child pair, then the whole new list after each spawn, ordered by child, and the list without a child once it is deleted, also when its parent is",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* create(R1, dir);
            const next = yield* pairsOf;
            const items = [yield* next];
            const first = yield* spawned(R1, dir);
            items.push(yield* next);
            const second = yield* spawned(R1, dir);
            items.push(yield* next);
            const grandchild = yield* spawned(first, dir);
            items.push(yield* next);
            yield* removed(second);
            items.push(yield* next);
            yield* removed(first);
            const emptied = yield* Effect.repeat(next, { until: (item) => item.length === 0 });
            return { first, second, grandchild, items, emptied };
          }),
        );
        const { first, second, grandchild } = seen;
        const one = { parent: R1, child: first };
        const two = { parent: R1, child: second };
        const three = { parent: first, child: grandchild };
        expect(seen.items).toStrictEqual([
          [],
          [one],
          byChild([one, two]),
          byChild([one, two, three]),
          byChild([one, three]),
        ]);
        expect(seen.emptied).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect("orders the pairs by child, not by when each child was spawned", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const models = yield* scriptedModels;
      const seen = yield* asUi(
        dir,
        models,
        Effect.gen(function* () {
          yield* create(R1, dir);
          const next = yield* pairsOf;
          yield* next;
          const children: Array<SessionId> = [];
          const inSpawnOrder = () => children.join() === children.toSorted().join();
          let item: ReadonlyArray<Pair> = [];
          while (inSpawnOrder()) {
            children.push(yield* spawned(R1, dir));
            item = yield* next;
          }
          return { children, item };
        }),
      );
      expect(seen.item).toStrictEqual(
        seen.children
          .map((child) => ({ parent: R1, child }))
          .toSorted((a, b) => (a.child < b.child ? -1 : 1)),
      );
    }).pipe(Effect.scoped),
  );

  it.effect("keeps a child whose delete failed and kept its session", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const models = yield* scriptedModels;
      const failOnce: { ref: SessionId | undefined } = { ref: undefined };
      const seen = yield* asUi(
        dir,
        models,
        Effect.gen(function* () {
          yield* create(R1, dir);
          const kept = yield* spawned(R1, dir);
          const next = yield* pairsOf;
          const items = [yield* next];
          failOnce.ref = kept;
          yield* Effect.exit(removed(kept));
          const later = yield* spawned(R1, dir);
          items.push(yield* next);
          return { kept, later, items };
        }),
        { more: [cleanup(failOnce)] },
      );
      const kept = { parent: R1, child: seen.kept };
      expect(seen.items).toStrictEqual([
        [kept],
        byChild([kept, { parent: R1, child: seen.later }]),
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect("leaves out a child whose session pico/transcript/delete removes directly", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const models = yield* scriptedModels;
      const seen = yield* asUi(
        dir,
        models,
        Effect.gen(function* () {
          yield* create(R1, dir);
          const gone = yield* spawned(R1, dir);
          const next = yield* pairsOf;
          const items = [yield* next];
          yield* Actions.call(TranscriptApi.actions.delete, { session: gone });
          items.push(yield* next);
          return { gone, items };
        }),
      );
      expect(seen.items).toStrictEqual([[{ parent: R1, child: seen.gone }], []]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "leaves out a deleted child whose id a new session takes before pico/sessions forgets it",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* create(R1, dir);
            const gone = yield* spawned(R1, dir);
            const next = yield* pairsOf;
            const items = [yield* next];
            yield* removed(gone);
            items.push(yield* next);
            yield* Actions.call(TranscriptApi.actions.create, { id: gone, cwd: dir });
            yield* Actions.call(TranscriptApi.actions.write, {
              session: gone,
              entries: [{ kind: "note", data: "a new session under the old id" }],
            });
            const later = yield* spawned(R1, dir);
            items.push(yield* next);
            return { gone, later, items };
          }),
        );
        expect(seen.items).toStrictEqual([
          [{ parent: R1, child: seen.gone }],
          [],
          [{ parent: R1, child: seen.later }],
        ]);
      }).pipe(Effect.scoped),
  );
});
