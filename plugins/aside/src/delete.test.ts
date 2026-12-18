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
  texts,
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
    "stops an ask waiting on the model when the session is deleted, so a session created again with its id gets no aside",
    () =>
      withKernel((kit) =>
        Effect.gen(function* () {
          yield* afterA(kit);
          const asking = yield* Effect.forkChild(ask("old private question"));
          const held = yield* kit.next;
          expect(yield* deleteS1).toStrictEqual({ _tag: "Deleted" });
          expect(yield* Fiber.join(asking)).toStrictEqual({ _tag: "NoSession" });
          yield* create();
          yield* kit.reply(held, text("old private answer"));
          yield* settle;
          yield* kit.send(2, "B");
          const run = yield* kit.answer(text("reply to B"));
          expect(run.messages).toStrictEqual([user("B")]);
          yield* untilRunEnds(S1, 1);
          expect(asides(yield* readAll(S1))).toStrictEqual([]);
        }),
      ),
  );

  it.effect(
    "stops a share waiting on the model when the session is deleted, so a session created again with its id gets no notice",
    () =>
      withKernel((kit) =>
        Effect.gen(function* () {
          const { thread } = yield* withExchange(kit);
          const sharing = yield* Effect.forkChild(share(thread));
          const held = yield* kit.next;
          expect(yield* deleteS1).toStrictEqual({ _tag: "Deleted" });
          expect(yield* Fiber.join(sharing)).toStrictEqual({ _tag: "NoSession" });
          yield* create();
          yield* kit.reply(held, text("old private context"));
          yield* settle;
          yield* kit.send(2, "B");
          const run = yield* kit.answer(text("reply to B"));
          expect(texts(run.messages)).toStrictEqual(["B"]);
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

  it.effect("answers NoSession when the session is gone by the time ask writes", () =>
    withKernel((kit) =>
      Effect.gen(function* () {
        yield* afterA(kit);
        const asking = yield* Effect.forkChild(ask("which printer?"));
        const held = yield* kit.next;
        yield* Actions.call(TranscriptApi.actions.delete, { session: S1 });
        yield* kit.reply(held, text("room 4"));
        expect(yield* Fiber.join(asking)).toStrictEqual({ _tag: "NoSession" });
      }),
    ),
  );

  it.effect("answers NoSession when the session is gone by the time share writes", () =>
    withKernel((kit) =>
      Effect.gen(function* () {
        const { thread } = yield* withExchange(kit);
        const sharing = yield* Effect.forkChild(share(thread));
        const held = yield* kit.next;
        yield* Actions.call(TranscriptApi.actions.delete, { session: S1 });
        yield* kit.reply(held, text("use room 4"));
        expect(yield* Fiber.join(sharing)).toStrictEqual({ _tag: "NoSession" });
      }),
    ),
  );
});
