import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import { Actions, Hooks } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import {
  answer,
  asUi,
  I2,
  nextRequest,
  readAll,
  S1,
  scriptedModels,
  settle,
  text,
  user,
} from "../../test/loop.ts";
import { openRun, resumeRuns } from "../../test/resume-runs.ts";

const { send } = LoopApi.actions;

describe("the resume-runs hook", () => {
  it.effect("keeps an open run paused for a handler that answers after the started limit", () =>
    Effect.gen(function* () {
      const dir = yield* openRun;
      const models = yield* scriptedModels;
      const seen = yield* asUi(
        models,
        Effect.gen(function* () {
          const before = yield* readAll(S1);
          yield* TestClock.adjust("5 seconds");
          yield* TestClock.withLive(Effect.sleep("200 millis"));
          const early = models.seen.length;
          yield* TestClock.adjust("6 seconds");
          yield* TestClock.withLive(Effect.sleep("200 millis"));
          const late = { requests: models.seen.length, entries: yield* readAll(S1) };
          yield* Actions.call(send, { session: S1, id: I2, text: "还是不行" });
          const request = yield* answer(models, text("换根线"));
          return { before, early, late, request: request.input };
        }),
        {
          dir,
          more: () =>
            Hooks.on(resumeRuns, () => Effect.as(Effect.sleep("11 seconds"), { resume: false }), {
              stage: "extend",
              timeout: Duration.seconds(30),
            }),
        },
      );
      expect(seen.early).toBe(0);
      expect(seen.late.requests).toBe(0);
      expect(seen.late.entries).toStrictEqual(seen.before);
      expect(seen.request.messages).toStrictEqual([user("打印机打印不了"), user("还是不行")]);
    }).pipe(Effect.scoped),
  );

  it.effect("starts no run before a slow handler has answered", () =>
    Effect.gen(function* () {
      const dir = yield* openRun;
      const models = yield* scriptedModels;
      const answered = yield* Deferred.make<void>();
      const seen = yield* asUi(
        models,
        Effect.gen(function* () {
          const before = yield* readAll(S1);
          yield* TestClock.withLive(Effect.sleep("200 millis"));
          const early = yield* readAll(S1);
          yield* Deferred.succeed(answered, undefined);
          yield* TestClock.withLive(Effect.sleep("200 millis"));
          return { before, early, late: yield* readAll(S1) };
        }),
        {
          dir,
          more: () =>
            Hooks.on(resumeRuns, () => Effect.as(Deferred.await(answered), { resume: false }), {
              stage: "extend",
            }),
        },
      );
      expect(seen.early).toStrictEqual(seen.before);
      expect(seen.late).toStrictEqual(seen.before);
      expect(models.seen).toStrictEqual([]);
    }).pipe(Effect.scoped),
  );

  it.effect("resumes the open run and answers a send when a handler hangs", () =>
    Effect.gen(function* () {
      const dir = yield* openRun;
      const models = yield* scriptedModels;
      const sent = yield* asUi(
        models,
        Effect.gen(function* () {
          const sending = yield* Effect.forkChild(
            Actions.call(send, { session: S1, id: I2, text: "还是不行" }),
          );
          yield* settle;
          yield* TestClock.adjust("11 seconds");
          yield* nextRequest(models);
          return yield* Fiber.join(sending);
        }),
        { dir, more: () => Hooks.on(resumeRuns, () => Effect.never, { stage: "extend" }) },
      );
      expect(sent._tag).toBe("Sent");
    }).pipe(Effect.scoped),
  );
});
