import { describe, expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import type * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import { Actions } from "@usepico/kernel-api";
import { JobsApi } from "@usepico/jobs/api";
import { LoopApi } from "@usepico/loop/api";
import {
  assistantCalls,
  asUi,
  begin,
  calls,
  end,
  I2,
  J1,
  J2,
  J3,
  nextRequest,
  notice,
  reply,
  requestWaiting,
  result,
  S1,
  scriptedModels,
  settle,
  started,
  untilWaiting,
  watchedTranscript,
  user,
} from "../test/jobs.ts";

const hour = 3_500_000;
const arrived = "New input came in; it follows this result.";

describe("wait", () => {
  it.effect(
    "returns once input comes in: a job's report two seconds into the wait, a user message, or a report that came in before the call; with no job running and no input waiting, fails after one second saying there is nothing to wait for; with a timeout of 8 seconds, still waits after the kernel's default of 5 seconds and says it timed out after 8; refuses a timeout past 3500 seconds, which would outlast the tool call's hour",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const watched = yield* watchedTranscript;
        type Request = Effect.Success<ReturnType<typeof nextRequest>>;
        const millis: Array<number> = [];
        const timedRequest = Effect.gen(function* () {
          const from = yield* Clock.currentTimeMillis;
          const request = yield* nextRequest(models);
          millis.push((yield* Clock.currentTimeMillis) - from);
          return request;
        });
        const waits = (request: Request, input: Schema.Json, call: string, wait: number) =>
          Effect.gen(function* () {
            // Drops the looks of earlier wait calls, so untilWaiting waits for this call's.
            yield* Queue.clear(watched.looks);
            yield* reply(request, calls("wait", input, call));
            yield* untilWaiting(watched, wait);
          });
        const seen = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* started();
            const tooLong = yield* Effect.result(
              Actions.call(JobsApi.actions.wait, { session: S1, timeout: 3501 }),
            );
            yield* begin({ id: J1, session: S1, title: "bun test" });
            yield* waits(yield* nextRequest(models), {}, "call_1", hour);
            yield* TestClock.adjust(Duration.seconds(2));
            yield* settle;
            const at2 = yield* requestWaiting(models);
            yield* end({ id: J1, state: "done", report: "12 passed" });
            const report = yield* timedRequest;
            yield* begin({ id: J2, session: S1, title: "bun lint" });
            yield* waits(report, {}, "call_2", hour);
            yield* Actions.call(LoopApi.actions.send, { session: S1, id: I2, text: "先停一下" });
            const message = yield* timedRequest;
            yield* end({ id: J2, state: "done", report: "clean" });
            yield* reply(message, calls("wait", {}, "call_3"));
            yield* waits(yield* timedRequest, {}, "call_4", 1000);
            const at0 = yield* requestWaiting(models);
            yield* TestClock.adjust(Duration.seconds(1));
            const nothing = yield* timedRequest;
            yield* begin({ id: J3, session: S1, title: "bun build" });
            yield* waits(nothing, { timeout: 8 }, "call_5", 8000);
            yield* TestClock.adjust(Duration.seconds(7));
            yield* settle;
            const at7 = yield* requestWaiting(models);
            yield* TestClock.adjust(Duration.seconds(1));
            const timedOut = yield* timedRequest;
            return {
              tooLong: tooLong._tag === "Failure" ? tooLong.failure.reason._tag : tooLong._tag,
              early: [at2, at0, at7],
              messages: timedOut.input.messages,
            };
          }),
          { transcript: watched.definition },
        );
        expect(seen.tooLong).toBe("Invalid");
        expect(seen.early).toStrictEqual([false, false, false]);
        expect(millis).toStrictEqual([0, 0, 0, 0, 0]);
        expect(seen.messages).toStrictEqual([
          user("跑一下测试"),
          assistantCalls("wait", {}),
          result(arrived),
          notice(`"bun test" done (acme/worker, job ${J1})\n12 passed`),
          assistantCalls("wait", {}, "call_2"),
          result(arrived, false, "call_2"),
          user("先停一下"),
          assistantCalls("wait", {}, "call_3"),
          result(arrived, false, "call_3"),
          notice(`"bun lint" done (acme/worker, job ${J2})\nclean`),
          assistantCalls("wait", {}, "call_4"),
          result(
            "wait (pico/jobs/wait) failed: Nothing to wait for: no job of this session is running.",
            true,
            "call_4",
          ),
          assistantCalls("wait", { timeout: 8 }, "call_5"),
          result("No new input came in within 8 seconds.", false, "call_5"),
        ]);
      }).pipe(Effect.scoped),
  );
});
