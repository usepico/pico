import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { Actions } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { TranscriptApi } from "@usepico/transcript/api";
import {
  afterA,
  ask,
  asides,
  create,
  type Kit,
  readAll,
  S1,
  settle,
  share,
  text,
  untilRunEnds,
  user,
  withExchange,
  withKernel,
} from "../test/aside.ts";

const deleteS1 = Effect.gen(function* () {
  yield* Actions.call(LoopApi.actions.archive, { session: S1, archived: true });
  return yield* Actions.call(LoopApi.actions.delete, { session: S1 });
});

// S1 created again after a delete, sent B, and its run answered; returns that run's request.
const recreatedRun = (kit: Kit) =>
  Effect.gen(function* () {
    yield* create();
    yield* kit.send(2, "B");
    const run = yield* kit.answer(text("reply to B"));
    yield* untilRunEnds(S1, 1);
    return run;
  });

describe("pico/aside and pico/loop/delete", () => {
  it.effect(
    "stops an ask and a share waiting on the model when the session is deleted, so a session created again with its id gets no aside and no notice",
    () =>
      withKernel((kit) =>
        Effect.gen(function* () {
          const { thread } = yield* withExchange(kit);
          const asking = yield* Effect.forkChild(ask("old private question"));
          const askHeld = yield* kit.next;
          const sharing = yield* Effect.forkChild(share(thread));
          const shareHeld = yield* kit.next;
          expect(yield* deleteS1).toStrictEqual({ _tag: "Deleted" });
          yield* create();
          yield* kit.reply(askHeld, text("old private answer"));
          yield* kit.reply(shareHeld, text("old private context"));
          expect(yield* Effect.all([Fiber.join(asking), Fiber.join(sharing)])).toStrictEqual([
            { _tag: "NoSession" },
            { _tag: "NoSession" },
          ]);
          yield* kit.send(2, "B");
          const run = yield* kit.answer(text("reply to B"));
          expect(run.messages).toStrictEqual([user("B")]);
          yield* untilRunEnds(S1, 1);
          expect(asides(yield* readAll(S1))).toStrictEqual([]);
        }),
      ),
  );

  it.effect(
    "answers NoSession, calling no model, for an ask that starts while the delete runs its cleanup",
    () => {
      let during: Deferred.Deferred<unknown> | undefined;
      return withKernel(
        (kit) =>
          Effect.gen(function* () {
            yield* afterA(kit);
            const before = kit.seen.length;
            expect(yield* deleteS1).toStrictEqual({ _tag: "Deleted" });
            const output = yield* Deferred.await(during ?? (yield* Effect.die("no hook ran")));
            expect(output).toStrictEqual({ _tag: "NoSession" });
            expect(kit.seen).toHaveLength(before);
            expect(yield* recreatedRun(kit)).toMatchObject({ messages: [user("B")] });
            expect(asides(yield* readAll(S1))).toStrictEqual([]);
          }),
        {
          onDeleted: (kit) =>
            Effect.gen(function* () {
              const output = Deferred.makeUnsafe<unknown>();
              during = output;
              const asking = yield* Effect.forkChild(ask("asked during the delete"));
              // Without the check, the ask reaches the model before the session is gone.
              const first = yield* Effect.raceFirst(
                Fiber.join(asking),
                Effect.as(
                  Effect.flatMap(kit.next, (request) => kit.reply(request, text("late"))),
                  "called the model" as const,
                ),
              );
              yield* Deferred.succeed(output, first);
            }),
        },
      );
    },
  );

  it.effect(
    "returns from the delete only after an ask it stops leaves a call that cannot be interrupted",
    () => {
      let armed = false;
      const entered = Deferred.makeUnsafe<void>();
      const order: Array<string> = [];
      return withKernel(
        (kit) =>
          Effect.gen(function* () {
            yield* afterA(kit);
            armed = true;
            const asking = yield* Effect.forkChild(ask("which printer?"));
            yield* Deferred.await(entered);
            expect(yield* deleteS1).toStrictEqual({ _tag: "Deleted" });
            expect(order).toStrictEqual(["the call ended", "a later deleted handler ran"]);
            expect(yield* Fiber.join(asking)).toStrictEqual({ _tag: "NoSession" });
            expect(kit.seen).toHaveLength(1);
          }),
        {
          // Stands in for a transcript write or a notify under way when the delete comes: an
          // action call that sees the interrupt and still takes many turns to end.
          onReply: Effect.uninterruptibleMask((restore) =>
            Effect.gen(function* () {
              if (!armed) return;
              armed = false;
              yield* Deferred.succeed(entered, undefined);
              yield* Effect.exit(restore(Effect.never));
              yield* settle;
              order.push("the call ended");
            }),
          ),
          onDeleted: () => Effect.sync(() => void order.push("a later deleted handler ran")),
        },
      );
    },
  );

  it.effect("answers NoSession when the session is gone by the time ask or share writes", () =>
    withKernel((kit) =>
      Effect.gen(function* () {
        const { thread } = yield* withExchange(kit);
        const asking = yield* Effect.forkChild(ask("which printer?"));
        const askHeld = yield* kit.next;
        const sharing = yield* Effect.forkChild(share(thread));
        const shareHeld = yield* kit.next;
        yield* Actions.call(TranscriptApi.actions.delete, { session: S1 });
        yield* kit.reply(askHeld, text("room 4"));
        yield* kit.reply(shareHeld, text("use room 4"));
        expect(yield* Effect.all([Fiber.join(asking), Fiber.join(sharing)])).toStrictEqual([
          { _tag: "NoSession" },
          { _tag: "NoSession" },
        ]);
      }),
    ),
  );

  it.effect(
    "answers NoSession when the session is deleted after the reply was recorded and before the aside is written",
    () => {
      let armed = false;
      return withKernel(
        (kit) =>
          Effect.gen(function* () {
            yield* withExchange(kit);
            armed = true;
            const asking = yield* Effect.forkChild(ask("which printer?"));
            yield* kit.answer(text("room 4"));
            expect(yield* Fiber.join(asking)).toStrictEqual({ _tag: "NoSession" });
          }),
        {
          beforeWrite: Effect.suspend(() =>
            armed
              ? Effect.asVoid(
                  Effect.ignore(Actions.call(TranscriptApi.actions.delete, { session: S1 })),
                )
              : Effect.void,
          ),
        },
      );
    },
  );

  it.effect(
    "answers NoSession when the session is deleted after the reply was recorded and before the share is written",
    () => {
      let armed = false;
      return withKernel(
        (kit) =>
          Effect.gen(function* () {
            const { thread } = yield* withExchange(kit);
            armed = true;
            const asking = yield* Effect.forkChild(share(thread));
            yield* kit.answer(text("use room 4"));
            expect(yield* Fiber.join(asking)).toStrictEqual({ _tag: "NoSession" });
          }),
        {
          beforeWrite: Effect.suspend(() =>
            armed
              ? Effect.asVoid(
                  Effect.ignore(Actions.call(TranscriptApi.actions.delete, { session: S1 })),
                )
              : Effect.void,
          ),
        },
      );
    },
  );
});
