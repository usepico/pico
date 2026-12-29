import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Actions } from "@usepico/kernel-api";
import { JobsApi } from "@usepico/jobs/api";
import {
  answer,
  assistantCalls,
  asUi,
  begin,
  createArchived,
  calls,
  end,
  failureOf,
  inputsKeyed,
  J1,
  J2,
  J3,
  J4,
  nextRequest,
  notice,
  readAll,
  reply,
  result,
  S1,
  S2,
  scriptedModels,
  started,
  stops,
} from "../test/jobs.ts";

describe("cancel", () => {
  it.effect(
    "calls the owner's cancel action with the job's id, and the owner's cancelled report follows the result; when the owner's cancel action fails, ends the job as cancelled with the reason and delivers it once, and the owner's late finish answers AlreadyEnded; fails for a job of another session, an id no job has, an id that is not a ULID and a job that already ended, and calls no cancel action",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* started();
            yield* createArchived(S2);
            yield* begin({ id: J1, session: S1, title: "bun test" });
            yield* begin({ id: J2, session: S1, title: "bun lint", stubborn: true });
            yield* begin({ id: J4, session: S2, title: "bun build" });
            yield* end({ id: J4, state: "failed", report: "3 errors" });
            const refused = yield* Effect.forEach([J1, J3, "job-7", J4], (job) =>
              failureOf(Actions.call(JobsApi.actions.cancel, { job, session: S2 })),
            );
            const refusedStops = yield* stops({});
            yield* answer(models, calls("cancel", { job: J1 }));
            yield* reply(yield* nextRequest(models), calls("cancel", { job: J2 }, "call_2"));
            const next = yield* nextRequest(models);
            const late = yield* end({ id: J2, state: "done", report: "12 passed" });
            const entries = yield* readAll(S1);
            return {
              refused,
              refusedStops,
              next: next.input.messages.slice(-5),
              late,
              notices: [J1, J2].map((id) => inputsKeyed(id)(entries).length),
              stops: yield* stops({}),
            };
          }),
        );
        expect(seen.refused).toStrictEqual([
          `No job of this session has the id ${J1}.`,
          `No job of this session has the id ${J3}.`,
          "No job of this session has the id job-7.",
          `Job ${J4} already ended failed; there is nothing to cancel.`,
        ]);
        expect(seen.refusedStops).toStrictEqual([]);
        expect(seen.next).toStrictEqual([
          result(`Job ${J1} ended cancelled; its report follows this result.`),
          notice(`"bun test" cancelled (acme/worker, job ${J1})\nstopped on request`),
          assistantCalls("cancel", { job: J2 }, "call_2"),
          result(`Job ${J2} ended cancelled; its report follows this result.`, false, "call_2"),
          notice(
            `"bun lint" cancelled (acme/worker, job ${J2})\npico/jobs ended this job as cancelled because its cancel action acme/worker/stop failed, so the work may still be running: acme/worker cannot stop job ${J2}`,
          ),
        ]);
        expect(seen.late).toStrictEqual({ _tag: "AlreadyEnded", state: "cancelled" });
        expect(seen.notices).toStrictEqual([1, 1]);
        expect(seen.stops).toStrictEqual([
          { job: J1, by: "pico/jobs" },
          { job: J2, by: "pico/jobs" },
        ]);
      }).pipe(Effect.scoped),
  );
});
