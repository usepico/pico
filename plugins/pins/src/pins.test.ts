import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { Actions } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { SessionId } from "@usepico/transcript/api";
import { PinsApi } from "../src/api.ts";
import { A, asPins, B, C, firstList, made, pin, scriptedModels } from "../test/pins.ts";

const { archive } = LoopApi.actions;

describe("pico/pins/pin", () => {
  it.effect(
    "lists the pins oldest first, keeps the place of a pin pinned again, and puts a session unpinned and pinned again last",
    () =>
      Effect.gen(function* () {
        const answers = yield* asPins(
          yield* scriptedModels,
          Effect.gen(function* () {
            yield* made(A, B, C);
            const first = [yield* pin(B, true), yield* pin(A, true), yield* pin(C, true)];
            const again = yield* pin(B, true);
            const afterAgain = yield* firstList;
            const unpinned = yield* pin(B, false);
            const afterUnpin = yield* firstList;
            yield* pin(B, true);
            return { first, again, afterAgain, unpinned, afterUnpin, last: yield* firstList };
          }),
        );
        expect(answers).toStrictEqual({
          first: [{ _tag: "Changed" }, { _tag: "Changed" }, { _tag: "Changed" }],
          again: { _tag: "Unchanged" },
          afterAgain: [B, A, C],
          unpinned: { _tag: "Changed" },
          afterUnpin: [A, C],
          last: [A, C, B],
        });
      }).pipe(Effect.scoped),
  );

  it.effect("answers Unchanged for an unpin of a session that is not pinned", () =>
    Effect.gen(function* () {
      const answer = yield* asPins(
        yield* scriptedModels,
        Effect.gen(function* () {
          yield* made(A);
          return yield* pin(A, false);
        }),
      );
      expect(answer).toStrictEqual({ _tag: "Unchanged" });
    }).pipe(Effect.scoped),
  );

  it.effect("ends in one pin for two calls at once", () =>
    Effect.gen(function* () {
      const result = yield* asPins(
        yield* scriptedModels,
        Effect.gen(function* () {
          yield* made(A);
          const answers = yield* Effect.all([pin(A, true), pin(A, true)], {
            concurrency: "unbounded",
          });
          return { answers: answers.map(({ _tag }) => _tag).toSorted(), list: yield* firstList };
        }),
      );
      expect(result).toStrictEqual({ answers: ["Changed", "Unchanged"], list: [A] });
    }).pipe(Effect.scoped),
  );

  it.effect("answers NoSession, pinning nothing, for a session pico does not have", () =>
    Effect.gen(function* () {
      const result = yield* asPins(
        yield* scriptedModels,
        Effect.gen(function* () {
          return {
            pinned: yield* pin(SessionId.make("01KDVDNA006WS0A7AS7VS1T4T0"), true),
            unpinned: yield* pin(SessionId.make("01KDVDNA006WS0A7AS7VS1T4T0"), false),
            list: yield* firstList,
          };
        }),
      );
      expect(result).toStrictEqual({
        pinned: { _tag: "NoSession" },
        unpinned: { _tag: "NoSession" },
        list: [],
      });
    }).pipe(Effect.scoped),
  );

  it.effect("keeps the pin of an archived session, and of one that comes back", () =>
    Effect.gen(function* () {
      const lists = yield* asPins(
        yield* scriptedModels,
        Effect.gen(function* () {
          yield* made(A, B);
          yield* pin(A, true);
          yield* pin(B, true);
          yield* Actions.call(archive, { session: A, archived: true });
          const archived = yield* firstList;
          yield* Actions.call(archive, { session: A, archived: false });
          return { archived, back: yield* firstList };
        }),
      );
      expect(lists).toStrictEqual({ archived: [A, B], back: [A, B] });
    }).pipe(Effect.scoped),
  );
});

describe("pico/pins/list", () => {
  it.effect(
    "sends the whole new list after each change and nothing for a call that changed nothing",
    () =>
      Effect.gen(function* () {
        const seen = yield* asPins(
          yield* scriptedModels,
          Effect.gen(function* () {
            yield* made(A, B);
            const lists = yield* Queue.unbounded<ReadonlyArray<SessionId>>();
            const reader = yield* Actions.subscribe(PinsApi.actions.list, {}).pipe(
              Effect.flatMap((stream) =>
                Stream.runForEach(stream, (list) => Queue.offer(lists, list)),
              ),
              Effect.forkScoped,
            );
            const next = Queue.take(lists);
            const initial = yield* next;
            yield* pin(A, true);
            yield* pin(A, true);
            const afterA = yield* next;
            yield* pin(B, true);
            const afterB = yield* next;
            yield* Fiber.interrupt(reader);
            return { initial, afterA, afterB, extra: yield* Queue.size(lists) };
          }),
        );
        expect(seen).toStrictEqual({ initial: [], afterA: [A], afterB: [A, B], extra: 0 });
      }).pipe(Effect.scoped),
  );
});
