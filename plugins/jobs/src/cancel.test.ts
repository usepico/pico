import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Formatter from "effect/Formatter";
import { type ActionFailed, Actions } from "@usepico/kernel-api";
import { JobsApi } from "@usepico/jobs/api";
import { LoopApi } from "@usepico/loop/api";
import {
  answer,
  asUi,
  begin,
  calls,
  create,
  dataDir,
  end,
  I1,
  inputsKeyed,
  J1,
  J2,
  J3,
  nextRequest,
  notice,
  readAll,
  result,
  S1,
  S2,
  scriptedModels,
  started,
  stops,
} from "../test/jobs.ts";

const failureOf = <A, R>(effect: Effect.Effect<A, ActionFailed, R>) =>
  Effect.matchEffect(effect, {
    onFailure: ({ message }) => Effect.succeed(message),
    onSuccess: (output) =>
      Effect.die(new Error(`expected a failure, got ${Formatter.format(output)}`)),
  });

const forced = (message: string) =>
  `job ${J1} cancelled: acme/worker "bun test"\npico/jobs ended this job as cancelled because its cancel action acme/worker/stop failed, so the work may still be running: ${message}`;

describe("cancel", () => {
  it.effect(
    "calls the owner's cancel action with the job's id, and the owner's cancelled report follows the result",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          yield* dataDir,
          models,
          Effect.gen(function* () {
            yield* started();
            yield* begin({ id: J1, session: S1, title: "bun test" });
            yield* answer(models, calls("cancel", { job: J1 }));
            const next = yield* nextRequest(models);
            return { next: next.input.messages.slice(-2), stops: yield* stops({}) };
          }),
        );
        expect(seen.stops).toStrictEqual([{ job: J1, by: "pico/jobs" }]);
        expect(seen.next).toStrictEqual([
          result(`Job ${J1} ended cancelled; its report follows this result.`),
          notice(`job ${J1} cancelled: acme/worker "bun test"\nstopped on request`),
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "when the owner's cancel action fails, ends the job as cancelled with the reason and delivers it once; the owner's late finish answers AlreadyEnded",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          yield* dataDir,
          models,
          Effect.gen(function* () {
            yield* started();
            yield* begin({ id: J1, session: S1, title: "bun test", stubborn: true });
            yield* answer(models, calls("cancel", { job: J1 }));
            const next = yield* nextRequest(models);
            const late = yield* end({ id: J1, state: "done", report: "12 passed" });
            const notices = inputsKeyed(J1)(yield* readAll(S1));
            return { next: next.input.messages.slice(-2), late, notices: notices.length };
          }),
        );
        expect(seen.next).toStrictEqual([
          result(`Job ${J1} ended cancelled; its report follows this result.`),
          notice(forced(`acme/worker cannot stop job ${J1}`)),
        ]);
        expect(seen.late).toStrictEqual({ _tag: "AlreadyEnded", state: "cancelled" });
        expect(seen.notices).toBe(1);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "when the owner is off after a restart, ends the job as cancelled with the reason and delivers it",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const dir = yield* dataDir;
        yield* asUi(
          dir,
          models,
          Effect.andThen(create(S1), begin({ id: J1, session: S1, title: "bun test" })),
        );
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* Actions.call(LoopApi.actions.send, { session: S1, id: I1, text: "停掉它" });
            yield* answer(models, calls("cancel", { job: J1 }));
            const next = yield* nextRequest(models);
            return next.input.messages.slice(-2);
          }),
          { worker: false },
        );
        expect(seen).toStrictEqual([
          result(`Job ${J1} ended cancelled; its report follows this result.`),
          notice(forced("action acme/worker/stop not found: no plugin that is on defines it")),
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect("answers an id that is not a ULID as one no job of this session has", () =>
    Effect.gen(function* () {
      const models = yield* scriptedModels;
      const next = yield* asUi(
        yield* dataDir,
        models,
        Effect.gen(function* () {
          yield* started();
          yield* answer(models, calls("cancel", { job: "job-7" }));
          return (yield* nextRequest(models)).input.messages.at(-1);
        }),
      );
      expect(next).toStrictEqual(
        result("cancel (pico/jobs/cancel) failed: No job of this session has the id job-7.", true),
      );
    }).pipe(Effect.scoped),
  );

  it.effect(
    "fails for a job of another session, an id no job has and a job that already ended, and calls no cancel action",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          yield* dataDir,
          models,
          Effect.gen(function* () {
            yield* create(S1);
            yield* create(S2);
            yield* begin({ id: J1, session: S2, title: "bun test" });
            yield* begin({ id: J2, session: S1, title: "bun lint" });
            yield* end({ id: J2, state: "failed", report: "3 errors" });
            const cancel = (job: typeof J1) =>
              failureOf(Actions.call(JobsApi.actions.cancel, { job, session: S1 }));
            return {
              other: yield* cancel(J1),
              unknown: yield* cancel(J3),
              over: yield* cancel(J2),
              stops: yield* stops({}),
            };
          }),
        );
        expect(seen).toStrictEqual({
          other: `No job of this session has the id ${J1}.`,
          unknown: `No job of this session has the id ${J3}.`,
          over: `Job ${J2} already ended failed; there is nothing to cancel.`,
          stops: [],
        });
      }).pipe(Effect.scoped),
  );
});
