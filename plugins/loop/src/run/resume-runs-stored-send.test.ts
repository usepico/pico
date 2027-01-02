import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import { Actions, Decision, Hooks } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { Seq, TranscriptApi } from "@usepico/transcript/api";
import {
  answer,
  asUi,
  I2,
  I3,
  onActionCall,
  readAll,
  runEnds,
  S1,
  scriptedModels,
  settle,
  text,
  until,
  user,
  watchedTranscript,
} from "../../test/loop.ts";
import {
  answeringLater,
  failingNextStateRead,
  halfDoneCall,
  idleSession,
  kinds,
  openRun,
  pausing,
  recordingCalls,
} from "../../test/resume-runs.ts";

const { notify, send } = LoopApi.actions;

const isKinds = Schema.is(
  Schema.Struct({ entries: Schema.Array(Schema.Struct({ kind: Schema.String })) }),
);

const writesInput = (input: unknown) =>
  isKinds(input) && input.entries.some(({ kind }) => kind === "input");

describe("the resume-runs hook", () => {
  it.effect("goes on with a message whose send was interrupted after the input was stored", () =>
    Effect.gen(function* () {
      const dir = yield* openRun;
      const models = yield* scriptedModels;
      const held = yield* watchedTranscript(I2);
      const seen = yield* asUi(
        models,
        Effect.gen(function* () {
          const sending = yield* Effect.forkChild(
            Actions.call(send, { session: S1, id: I2, text: "还是不行" }),
          );
          yield* Deferred.await(held.committed);
          yield* Fiber.interrupt(sending);
          const request = yield* answer(models, text("换根线"));
          const retried = yield* Actions.call(send, { session: S1, id: I2, text: "还是不行" });
          return { request: request.input, retried, entries: yield* until(S1, runEnds(1)) };
        }),
        { dir, more: () => pausing, transcript: held.definition },
      );
      expect(seen.request.messages).toStrictEqual([user("打印机打印不了"), user("还是不行")]);
      expect(seen.retried._tag).toBe("Duplicate");
      expect(kinds(seen.entries)).toContain("resume");
      expect(models.seen).toHaveLength(1);
    }).pipe(Effect.scoped),
  );

  it.effect("goes on in an idle session with a message whose send was interrupted", () =>
    Effect.gen(function* () {
      const dir = yield* idleSession;
      const models = yield* scriptedModels;
      const held = yield* watchedTranscript(I2);
      const request = yield* asUi(
        models,
        Effect.gen(function* () {
          const sending = yield* Effect.forkChild(
            Actions.call(send, { session: S1, id: I2, text: "再问一个" }),
          );
          yield* Deferred.await(held.committed);
          yield* Fiber.interrupt(sending);
          return (yield* answer(models, text("好"))).input;
        }),
        { dir, more: () => pausing, transcript: held.definition },
      );
      expect(request.messages.map(({ role }) => role)).toStrictEqual(["user", "assistant", "user"]);
      expect(request.messages.at(-1)).toStrictEqual(user("再问一个"));
    }).pipe(Effect.scoped),
  );

  it.effect("wakes nothing for a send that fails before its write", () =>
    Effect.gen(function* () {
      const dir = yield* openRun;
      const models = yield* scriptedModels;
      const failing = failingNextStateRead(S1);
      const seen = yield* asUi(
        models,
        Effect.gen(function* () {
          yield* settle;
          yield* failing.arm;
          const sent = yield* Effect.result(
            Actions.call(send, { session: S1, id: I2, text: "还是不行" }),
          );
          yield* TestClock.withLive(Effect.sleep("200 millis"));
          return { sent, entries: yield* readAll(S1) };
        }),
        { dir, more: () => Effect.andThen(pausing, failing.handler) },
      );
      expect(seen.sent._tag).toBe("Failure");
      expect(kinds(seen.entries)).toStrictEqual(["model", "input", "run-start"]);
      expect(models.seen).toStrictEqual([]);
    }).pipe(Effect.scoped),
  );

  it.effect("goes on, without the message, when the write of a send fails with no answer", () =>
    Effect.gen(function* () {
      const dir = yield* openRun;
      const models = yield* scriptedModels;
      const { request, sent } = yield* asUi(
        models,
        Effect.gen(function* () {
          const sent = yield* Effect.result(
            Actions.call(send, { session: S1, id: I2, text: "还是不行" }),
          );
          return { sent, request: (yield* answer(models, text("好"))).input };
        }),
        {
          dir,
          more: () =>
            Effect.andThen(
              pausing,
              onActionCall((value) =>
                Effect.succeed(
                  value.call.action === TranscriptApi.actions.write.name &&
                    value.call.by === LoopApi.name &&
                    value.decision._tag === "Continue" &&
                    writesInput(value.decision.input)
                    ? { call: value.call, decision: Decision.block("cannot write") }
                    : value,
                ),
              ),
            ),
        },
      );
      expect(sent._tag).toBe("Failure");
      expect(request.messages).toStrictEqual([user("打印机打印不了")]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "asks resume-tool-call, and runs no call again, for a paused run that a stored message woke",
    () =>
      Effect.gen(function* () {
        const dir = yield* halfDoneCall;
        const calls = recordingCalls();
        const models = yield* scriptedModels;
        const held = yield* watchedTranscript(I2);
        const request = yield* asUi(
          models,
          Effect.gen(function* () {
            const sending = yield* Effect.forkChild(
              Actions.call(send, { session: S1, id: I2, text: "还是不行" }),
            );
            yield* Deferred.await(held.committed);
            yield* Fiber.interrupt(sending);
            return (yield* answer(models, text("好"))).input;
          }),
          { dir, transcript: held.definition, more: () => Effect.andThen(pausing, calls.handlers) },
        );
        expect([calls.ran, calls.asked]).toStrictEqual([[], ["lpq"]]);
        expect(request.messages.at(-1)).toStrictEqual(user("还是不行"));
      }).pipe(Effect.scoped),
  );

  const first = {
    "a send": (text: string) => Actions.call(send, { session: S1, id: I2, text }),
    "a notice": (text: string) =>
      Actions.call(notify, { session: S1, id: I2, text, start: Seq.make(0) }),
  };

  for (const [name, fail] of Object.entries(first)) {
    it.effect(
      `resumes a paused run as a resumed one when a message stored after ${name} that failed before its write woke it`,
      () =>
        Effect.gen(function* () {
          const dir = yield* halfDoneCall;
          const calls = recordingCalls();
          const models = yield* scriptedModels;
          const failing = failingNextStateRead(S1);
          const later = answeringLater();
          const request = yield* asUi(
            models,
            Effect.gen(function* () {
              yield* settle;
              yield* failing.arm;
              const failed = yield* Effect.result(fail("first"));
              yield* Actions.call(send, { session: S1, id: I3, text: "换根线也不行" });
              yield* later.answer(false);
              return { failed, request: (yield* answer(models, text("好"))).input };
            }),
            {
              dir,
              more: () =>
                Effect.andThen(later.handler, Effect.andThen(failing.handler, calls.handlers)),
            },
          );
          expect(request.failed._tag).toBe("Failure");
          expect([calls.ran, calls.asked]).toStrictEqual([[], ["lpq"]]);
          expect(request.request.messages.at(-1)).toStrictEqual(user("换根线也不行"));
        }).pipe(Effect.scoped),
    );
  }
});
