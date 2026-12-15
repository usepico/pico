import { describe, expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import { Actions } from "@pico/kernel-api";
import { JobsApi } from "@pico/plugin-jobs/api";
import { LoopApi } from "@pico/plugin-loop/api";
import {
  answer,
  assistantCalls,
  asUi,
  begin,
  calls,
  create,
  dataDir,
  end,
  I2,
  J1,
  nextRequest,
  notice,
  reply,
  requestWaiting,
  result,
  runEnds,
  S1,
  scriptedModels,
  settle,
  sleepsUntil,
  started,
  text,
  until,
  untilWaiting,
  watchedTranscript,
  user,
} from "../test/jobs.ts";

const hour = 3_500_000;
const report = `job ${J1} done: acme/worker "bun test"\n12 passed`;
const arrived = "New input came in; it follows this result.";

// Clock time from now until the next model request comes in.
const timedRequest = (models: Effect.Success<typeof scriptedModels>) =>
  Effect.gen(function* () {
    const from = yield* Clock.currentTimeMillis;
    const request = yield* nextRequest(models);
    return { request, millis: (yield* Clock.currentTimeMillis) - from };
  });

describe("wait", () => {
  it.effect(
    "called while a job runs, returns once the job's report comes in two seconds later, carries no report, and the next request holds its result and then the notice",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const watched = yield* watchedTranscript;
        const seen = yield* asUi(
          yield* dataDir,
          models,
          Effect.gen(function* () {
            yield* started();
            yield* begin({ id: J1, session: S1, title: "bun test" });
            yield* answer(models, calls("wait", {}));
            yield* untilWaiting(watched, hour);
            yield* TestClock.adjust(Duration.seconds(2));
            yield* settle;
            const early = yield* requestWaiting(models);
            yield* end({ id: J1, state: "done", report: "12 passed" });
            const next = yield* timedRequest(models);
            yield* reply(next.request, text("好的"));
            yield* until(S1, runEnds(1));
            return { early, next };
          }),
          { transcript: watched.definition },
        );
        expect(seen.early).toBe(false);
        expect(seen.next.millis).toBe(0);
        expect(seen.next.request.input.messages).toStrictEqual([
          user("跑一下测试"),
          assistantCalls("wait", {}),
          result(arrived),
          notice(report),
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "called after the only job ended while the model wrote its reply, returns at once",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          yield* dataDir,
          models,
          Effect.gen(function* () {
            yield* started();
            yield* begin({ id: J1, session: S1, title: "bun test" });
            const first = yield* nextRequest(models);
            yield* end({ id: J1, state: "done", report: "12 passed" });
            yield* reply(first, calls("wait", {}));
            const next = yield* timedRequest(models);
            yield* reply(next.request, text("好的"));
            yield* until(S1, runEnds(1));
            return next;
          }),
        );
        expect(seen.millis).toBe(0);
        expect(seen.request.input.messages).toStrictEqual([
          user("跑一下测试"),
          assistantCalls("wait", {}),
          result(arrived),
          notice(report),
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect("returns when the user sends a message while a job runs", () =>
    Effect.gen(function* () {
      const models = yield* scriptedModels;
      const watched = yield* watchedTranscript;
      const seen = yield* asUi(
        yield* dataDir,
        models,
        Effect.gen(function* () {
          yield* started();
          yield* begin({ id: J1, session: S1, title: "bun test" });
          yield* answer(models, calls("wait", {}));
          yield* untilWaiting(watched, hour);
          yield* Actions.call(LoopApi.actions.send, { session: S1, id: I2, text: "先停一下" });
          const next = yield* timedRequest(models);
          yield* reply(next.request, text("好的"));
          yield* until(S1, runEnds(1));
          return next;
        }),
        { transcript: watched.definition },
      );
      expect(seen.millis).toBe(0);
      expect(seen.request.input.messages).toStrictEqual([
        user("跑一下测试"),
        assistantCalls("wait", {}),
        result(arrived),
        user("先停一下"),
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "with no job running and no input waiting, fails after one second saying there is nothing to wait for",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const watched = yield* watchedTranscript;
        const seen = yield* asUi(
          yield* dataDir,
          models,
          Effect.gen(function* () {
            yield* started();
            yield* answer(models, calls("wait", {}));
            yield* untilWaiting(watched, 1000);
            const early = yield* requestWaiting(models);
            yield* TestClock.adjust(Duration.seconds(1));
            const next = yield* timedRequest(models);
            yield* reply(next.request, text("好的"));
            yield* until(S1, runEnds(1));
            return { early, next };
          }),
          { transcript: watched.definition },
        );
        expect(seen.early).toBe(false);
        expect(seen.next.millis).toBe(0);
        expect(seen.next.request.input.messages.at(-1)).toStrictEqual(
          result(
            "wait (pico/jobs/wait) failed: Nothing to wait for: no job of this session is running.",
            true,
          ),
        );
      }).pipe(Effect.scoped),
  );

  it.effect(
    "with a timeout of 8 seconds, still waits after the kernel's default of 5 seconds and says it timed out after 8",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const watched = yield* watchedTranscript;
        const seen = yield* asUi(
          yield* dataDir,
          models,
          Effect.gen(function* () {
            yield* started();
            yield* begin({ id: J1, session: S1, title: "bun test" });
            yield* answer(models, calls("wait", { timeout: 8 }));
            yield* untilWaiting(watched, 8000);
            yield* TestClock.adjust(Duration.seconds(7));
            yield* settle;
            const at7 = yield* requestWaiting(models);
            yield* TestClock.adjust(Duration.seconds(1));
            const next = yield* timedRequest(models);
            yield* reply(next.request, text("好的"));
            yield* until(S1, runEnds(1));
            return { at7, next };
          }),
          { transcript: watched.definition },
        );
        expect(seen.at7).toBe(false);
        expect(seen.next.millis).toBe(0);
        expect(seen.next.request.input.messages.at(-1)).toStrictEqual(
          result("No new input came in within 8 seconds."),
        );
      }).pipe(Effect.scoped),
  );

  it.effect("ends at once when the run is interrupted", () =>
    Effect.gen(function* () {
      const models = yield* scriptedModels;
      const watched = yield* watchedTranscript;
      const seen = yield* asUi(
        yield* dataDir,
        models,
        Effect.gen(function* () {
          yield* started();
          yield* begin({ id: J1, session: S1, title: "bun test" });
          yield* answer(models, calls("wait", {}));
          yield* untilWaiting(watched, hour);
          const from = yield* Clock.currentTimeMillis;
          const before = yield* sleepsUntil(from + hour);
          const interrupted = yield* Actions.call(LoopApi.actions.interrupt, { session: S1 });
          const entries = yield* until(S1, runEnds(1));
          const millis = (yield* Clock.currentTimeMillis) - from;
          yield* settle;
          return {
            before,
            interrupted,
            millis,
            last: entries.at(-1)?.data,
            after: yield* sleepsUntil(from + hour),
            waiting: yield* requestWaiting(models),
          };
        }),
        { transcript: watched.definition },
      );
      expect(seen.before).toBe(true);
      expect(seen.interrupted._tag).toBe("Interrupted");
      expect(seen.after).toBe(false);
      expect(seen.millis).toBe(0);
      expect(seen.last).toStrictEqual({ _tag: "Interrupted" });
      expect(seen.waiting).toBe(false);
    }).pipe(Effect.scoped),
  );

  it.effect("refuses a timeout past 3500 seconds, which would outlast the tool call's hour", () =>
    Effect.gen(function* () {
      const models = yield* scriptedModels;
      const seen = yield* asUi(
        yield* dataDir,
        models,
        Effect.gen(function* () {
          yield* create(S1);
          return yield* Effect.result(
            Actions.call(JobsApi.actions.wait, { session: S1, timeout: 3501 }),
          );
        }),
      );
      expect(seen._tag === "Failure" ? seen.failure.reason._tag : seen._tag).toBe("Invalid");
    }).pipe(Effect.scoped),
  );
});
