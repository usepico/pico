import { Database } from "bun:sqlite";
import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { Actions, Hooks } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { TranscriptApi } from "@usepico/transcript/api";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { PinsApi } from "./api.ts";
import { A, asPins, B, firstList, made, pin, scriptedModels, tempDir } from "../test/pins.ts";

const { archive } = LoopApi.actions;

const rowsIn = (dir: string) => {
  const db = new Database(`${dir}/pins/pins.db`, { readonly: true });
  try {
    return db.query("SELECT session FROM pins").all();
  } finally {
    db.close();
  }
};

describe("pico/pins when a session is deleted", () => {
  it.effect(
    "drops its pin, and answers NoSession for a pin that comes while its delete runs and after it",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const stopped = yield* Deferred.make<void>();
        const go = yield* Deferred.make<void>();
        const answers = yield* asPins(
          yield* scriptedModels,
          Effect.gen(function* () {
            yield* made(A, B);
            yield* pin(A, true);
            yield* pin(B, true);
            yield* Actions.call(archive, { session: A, archived: true });
            const deleting = yield* Effect.forkChild(
              Actions.call(LoopApi.actions.delete, { session: A }),
            );
            yield* Deferred.await(stopped);
            const during = yield* pin(A, true);
            yield* Deferred.succeed(go, undefined);
            yield* Fiber.join(deleting);
            return { during, after: yield* pin(A, true), list: yield* firstList };
          }),
          {
            dir,
            more: Hooks.on(
              LoopApi.hooks.deleted,
              (value) =>
                Effect.gen(function* () {
                  yield* Deferred.succeed(stopped, undefined);
                  yield* Deferred.await(go);
                  return value;
                }),
              { stage: "final" },
            ),
          },
        );
        expect(answers).toStrictEqual({
          during: { _tag: "NoSession" },
          after: { _tag: "NoSession" },
          list: [B],
        });
        expect(rowsIn(dir)).toHaveLength(1);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps its pins across a restart, and drops those of sessions deleted while it was off when it starts",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        yield* asPins(
          yield* scriptedModels,
          Effect.gen(function* () {
            yield* made(A, B);
            yield* pin(B, true);
            yield* pin(A, true);
          }),
          { dir },
        );
        const kept = yield* asPins(yield* scriptedModels, firstList, { dir });
        expect(kept).toStrictEqual([B, A]);
        yield* asPins(
          yield* scriptedModels,
          Actions.call(TranscriptApi.actions.delete, { session: B }),
          { dir, on: false },
        );
        yield* asPins(
          yield* scriptedModels,
          Effect.repeat(Effect.yieldNow, { until: () => rowsIn(dir).length === 1 }),
          { dir },
        );
        expect(yield* asPins(yield* scriptedModels, firstList, { dir })).toStrictEqual([A]);
      }).pipe(Effect.scoped),
  );

  it.effect("sends no list for the delete of a session that was not pinned", () =>
    Effect.gen(function* () {
      const seen = yield* asPins(
        yield* scriptedModels,
        Effect.gen(function* () {
          yield* made(A, B);
          yield* pin(A, true);
          const lists = yield* Queue.unbounded<ReadonlyArray<string>>();
          yield* Actions.subscribe(PinsApi.actions.list, {}).pipe(
            Effect.flatMap((stream) =>
              Stream.runForEach(stream, (list) => Queue.offer(lists, list)),
            ),
            Effect.forkScoped,
          );
          const initial = yield* Queue.take(lists);
          yield* Actions.call(archive, { session: B, archived: true });
          yield* Actions.call(LoopApi.actions.delete, { session: B });
          yield* pin(B, true);
          yield* Actions.call(archive, { session: A, archived: true });
          yield* Actions.call(LoopApi.actions.delete, { session: A });
          return { initial, next: yield* Queue.take(lists) };
        }),
      );
      expect(seen).toStrictEqual({ initial: [A], next: [] });
    }).pipe(Effect.scoped),
  );
});
