import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Actions } from "@usepico/kernel-api";
import { JobsApi } from "@usepico/jobs/api";
import { LoopApi } from "@usepico/loop/api";
import { TranscriptApi } from "@usepico/transcript/api";
import {
  answer,
  asUi,
  begin,
  calls,
  create,
  I2,
  J1,
  J2,
  J3,
  nextRequest,
  notice,
  result,
  S1,
  S2,
  scriptedModels,
  settle,
  stops,
  tempDir,
} from "../test/jobs.ts";

const states = (session: typeof S1) =>
  Effect.map(Actions.call(JobsApi.actions.list, { session }), ({ jobs }) =>
    jobs.map(({ id, state }) => ({ id, state })).toSorted((a, b) => a.id.localeCompare(b.id)),
  );

describe("archiving a session", () => {
  it.effect(
    "cancels the session's running jobs through their owners and leaves other sessions' jobs and unarchiving alone",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* create(S1);
            yield* create(S2);
            yield* begin({ id: J1, session: S1, title: "bun test" });
            yield* begin({ id: J2, session: S1, title: "bun lint" });
            yield* begin({ id: J3, session: S2, title: "bun build" });
            yield* Actions.call(LoopApi.actions.archive, { session: S1, archived: true });
            const stopped = yield* stops({});
            yield* Actions.call(LoopApi.actions.archive, { session: S1, archived: false });
            yield* settle;
            return {
              stopped: stopped.map(({ job }) => job).toSorted(),
              again: (yield* stops({})).length,
              s1: yield* states(S1),
              s2: yield* states(S2),
            };
          }),
        );
        expect(seen).toStrictEqual({
          stopped: [J1, J2],
          again: 2,
          s1: [
            { id: J1, state: "cancelled" },
            { id: J2, state: "cancelled" },
          ],
          s2: [{ id: J3, state: "running" }],
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "after a restart, cancels the running jobs of a session whose archive entry pico wrote before it stopped, and cancel ends a job begun before the restart whose owner is off as cancelled with the reason and delivers it",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        yield* asUi(
          yield* scriptedModels,
          Effect.gen(function* () {
            yield* create(S1);
            yield* create(S2);
            yield* begin({ id: J1, session: S1, title: "bun test" });
            yield* begin({ id: J2, session: S2, title: "bun build" });
            yield* Actions.call(TranscriptApi.actions.write, {
              session: S1,
              entries: [{ kind: "archive", data: { archived: true } }],
            });
          }),
          { dir },
        );
        const archived = yield* asUi(
          yield* scriptedModels,
          Effect.gen(function* () {
            const stopped = yield* Effect.repeat(stops({}), { until: (all) => all.length > 0 });
            yield* settle;
            return {
              stopped: stopped.map(({ job }) => job),
              s1: yield* states(S1),
              s2: yield* states(S2),
            };
          }),
          { dir },
        );
        const models = yield* scriptedModels;
        const cancelled = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* Actions.call(LoopApi.actions.send, { session: S2, id: I2, text: "停掉它" });
            yield* answer(models, calls("cancel", { job: J2 }));
            return (yield* nextRequest(models)).input.messages.slice(-2);
          }),
          { dir, worker: false },
        );
        expect(archived).toStrictEqual({
          stopped: [J1],
          s1: [{ id: J1, state: "cancelled" }],
          s2: [{ id: J2, state: "running" }],
        });
        expect(cancelled).toStrictEqual([
          result(`Job ${J2} ended cancelled; its report follows this result.`),
          notice(
            `"bun build" cancelled (acme/worker, job ${J2})\npico/jobs ended this job as cancelled because its cancel action acme/worker/stop failed, so the work may still be running: action acme/worker/stop not found: no plugin that is on defines it`,
          ),
        ]);
      }).pipe(Effect.scoped),
  );
});
