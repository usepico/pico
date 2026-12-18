import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { Actions } from "@usepico/kernel-api";
import { UiApi } from "@usepico/ui/api";
import { withUi } from "../test/ui.ts";

const call = { action: "acme/alpha/view", input: {} };

const opens = Actions.subscribe(UiApi.actions.opens, {});

const open = (sent: typeof UiApi.actions.open.input.Type.call) =>
  Actions.call(UiApi.actions.open, { call: sent });

const nothingWithin = (items: Stream.Stream<unknown, unknown>) =>
  Effect.gen(function* () {
    const next = yield* Effect.forkChild(Stream.runHead(items));
    yield* TestClock.adjust("2 seconds");
    expect(next.pollUnsafe()).toBeUndefined();
    yield* Fiber.interrupt(next);
  });

describe("pico/ui/open", () => {
  it.effect(
    "delivers an open once to every pico/ui/opens subscription, with one id, answers how many it reached, and never to a later subscription",
    () =>
      withUi(
        ["alpha"],
        Effect.gen(function* () {
          const first = yield* opens;
          const second = yield* opens;
          expect(yield* open(call)).toStrictEqual({ reached: 2 });
          const [a] = yield* Stream.runCollect(Stream.take(first, 1));
          const [b] = yield* Stream.runCollect(Stream.take(second, 1));
          expect(a).toStrictEqual({ id: expect.any(String), call });
          expect(b).toStrictEqual(a);
          yield* nothingWithin(first);
          yield* nothingWithin(second);
          yield* nothingWithin(yield* opens);
        }),
      ),
  );

  it.effect(
    "accepts a call whose input differs from its view's in pico/ui/list, and delivers that input unchanged",
    () =>
      withUi(
        ["alpha"],
        Effect.gen(function* () {
          const items = yield* opens;
          const sent = { action: "acme/alpha/view", input: { session: "s-42" } };
          expect(yield* open(sent)).toStrictEqual({ reached: 1 });
          const [item] = yield* Stream.runCollect(Stream.take(items, 1));
          expect(item?.call).toStrictEqual(sent);
        }),
      ),
  );

  it.effect("gives each open a new id", () =>
    withUi(
      ["alpha"],
      Effect.gen(function* () {
        const items = yield* opens;
        yield* open(call);
        yield* open(call);
        const [a, b] = yield* Stream.runCollect(Stream.take(items, 2));
        expect(a?.id).not.toBe(b?.id);
      }),
    ),
  );

  it.effect("answers that it reached none when no subscription is open", () =>
    withUi(
      ["alpha"],
      Effect.gen(function* () {
        yield* Effect.scoped(
          Effect.flatMap(opens, (items) => Stream.runHead(Stream.take(items, 0))),
        );
        expect(yield* open(call)).toStrictEqual({ reached: 0 });
      }),
    ),
  );

  it.effect(
    "fails, naming the action, and delivers nothing when the call's action is no view's",
    () =>
      withUi(
        ["alpha"],
        Effect.gen(function* () {
          const items = yield* opens;
          const failed = yield* Effect.flip(open({ action: "acme/alpha/ping", input: {} }));
          expect(failed.message).toContain("acme/alpha/ping");
          yield* nothingWithin(items);
        }),
      ),
  );
  it.effect(
    "ends a subscription with a failure when an open comes while 16 wait unread, and counts only the subscriptions that received an open",
    () =>
      withUi(
        ["alpha"],
        Effect.gen(function* () {
          const stalled = yield* opens;
          const reading = yield* opens;
          const read = yield* Effect.forkChild(Stream.runCollect(Stream.take(reading, 40)));
          const reached = yield* Effect.forEach(Array.from({ length: 40 }), () =>
            Effect.map(open(call), (answer) => answer.reached),
          );
          expect((yield* Fiber.join(read)).length).toBe(40);
          // The kernel holds two more items of an unread subscription: one in its queue and one it waits to offer.
          const firstMissed = 16 + 2;
          expect(reached).toStrictEqual([
            ...Array.from({ length: firstMissed }, () => 2),
            ...Array.from({ length: 40 - firstMissed }, () => 1),
          ]);
          const delivered = yield* Ref.make(0);
          const drained = yield* Effect.forkChild(
            Effect.flip(
              Stream.runForEach(stalled, () => Ref.update(delivered, (count) => count + 1)),
            ),
          );
          yield* TestClock.adjust("2 seconds");
          const ended = drained.pollUnsafe();
          expect(ended && Exit.isSuccess(ended) ? ended.value.message : ended).toContain(
            "pico/ui/opens",
          );
          expect(yield* Ref.get(delivered)).toBe(firstMissed);
        }),
      ),
  );
});
