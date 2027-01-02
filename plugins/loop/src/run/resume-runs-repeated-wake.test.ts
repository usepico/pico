import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import { Actions, Hooks } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import {
  answer,
  asUi,
  I2,
  I3,
  nextRequest,
  readAll,
  S1,
  scriptedModels,
  text,
  user,
  watchedTranscript,
} from "../../test/loop.ts";
import {
  failingStateReads,
  halfDoneCall,
  idleSession,
  kinds,
  openRun,
  pausing,
} from "../../test/resume-runs.ts";

const { send } = LoopApi.actions;

const pause = TestClock.withLive(Effect.sleep("200 millis"));

describe("the resume-runs hook, for a session that was woken before", () => {
  it.effect(
    "goes on with an interrupted message although the next read of the run state fails",
    () =>
      Effect.gen(function* () {
        const dir = yield* openRun;
        const models = yield* scriptedModels;
        const held = yield* watchedTranscript(I2);
        const failing = failingStateReads(S1, 2);
        const request = yield* asUi(
          models,
          Effect.gen(function* () {
            const sending = yield* Effect.forkChild(
              Actions.call(send, { session: S1, id: I2, text: "还是不行" }),
            );
            yield* Deferred.await(held.committed);
            yield* failing.arm;
            yield* Fiber.interrupt(sending);
            return (yield* answer(models, text("换根线"))).input;
          }),
          {
            dir,
            transcript: held.definition,
            more: () => Effect.andThen(pausing, failing.handler),
          },
        );
        expect(request.messages).toStrictEqual([user("打印机打印不了"), user("还是不行")]);
      }).pipe(Effect.scoped),
  );

  it.effect("starts the run for a later message after the search for the run failed", () =>
    Effect.gen(function* () {
      const dir = yield* idleSession;
      const models = yield* scriptedModels;
      const held = yield* watchedTranscript(I2);
      const failing = failingStateReads(S1, 1);
      const request = yield* asUi(
        models,
        Effect.gen(function* () {
          const sending = yield* Effect.forkChild(
            Actions.call(send, { session: S1, id: I2, text: "再问一个" }),
          );
          yield* Deferred.await(held.committed);
          yield* failing.arm;
          yield* Fiber.interrupt(sending);
          yield* pause;
          expect(models.seen).toStrictEqual([]);
          yield* Actions.call(send, { session: S1, id: I3, text: "还有一个" });
          return (yield* answer(models, text("好"))).input;
        }),
        {
          dir,
          transcript: held.definition,
          more: () => Effect.andThen(pausing, failing.handler),
        },
      );
      expect(request.messages.slice(-2)).toStrictEqual([user("再问一个"), user("还有一个")]);
    }).pipe(Effect.scoped),
  );

  it.effect("leaves a run that waits for the model alone when another message arrives", () =>
    Effect.gen(function* () {
      const dir = yield* openRun;
      const models = yield* scriptedModels;
      const entries = yield* asUi(
        models,
        Effect.gen(function* () {
          yield* Actions.call(send, { session: S1, id: I2, text: "还是不行" });
          yield* nextRequest(models);
          yield* Actions.call(send, { session: S1, id: I3, text: "换根线" });
          yield* pause;
          expect(models.seen).toHaveLength(1);
          return yield* readAll(S1);
        }),
        { dir, more: () => pausing },
      );
      expect(kinds(entries).filter((kind) => kind === "resume")).toHaveLength(1);
    }).pipe(Effect.scoped),
  );

  it.effect("leaves a run inside a resumed tool call alone when another message arrives", () =>
    Effect.gen(function* () {
      const dir = yield* halfDoneCall;
      const models = yield* scriptedModels;
      const asked: Array<string> = [];
      const entries = yield* asUi(
        models,
        Effect.gen(function* () {
          yield* Actions.call(send, { session: S1, id: I2, text: "还是不行" });
          yield* pause;
          yield* Actions.call(send, { session: S1, id: I3, text: "换根线" });
          yield* pause;
          expect([asked, models.seen]).toStrictEqual([["lpq"], []]);
          return yield* readAll(S1);
        }),
        {
          dir,
          more: () =>
            Effect.andThen(
              pausing,
              Hooks.on(
                LoopApi.hooks["resume-tool-call"],
                (value) =>
                  Effect.andThen(
                    Effect.sync(() => asked.push(value.call.name)),
                    Effect.never,
                  ),
                { stage: "extend" },
              ),
            ),
        },
      );
      expect(kinds(entries).filter((kind) => kind === "resume")).toHaveLength(1);
    }).pipe(Effect.scoped),
  );
});
