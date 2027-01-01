import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Scheduler from "effect/Scheduler";
import * as Stream from "effect/Stream";
import { Actions } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { type Job, JobId, JobsApi } from "@usepico/jobs/api";
import {
  asUi,
  begin,
  create,
  end,
  J1,
  J2,
  J3,
  S1,
  S2,
  scriptedModels,
  settle,
  watchedLoop,
} from "../test/jobs.ts";

type Jobs = ReadonlyArray<Job>;

const pending = Actions.subscribe(JobsApi.actions.pending, { session: S1 });

const states = (jobs: Jobs) => jobs.map(({ id, state }) => ({ id, state }));

describe("pending", () => {
  it.effect(
    "streams the session's jobs that run or whose report pico/loop has not taken, first the list now and then each new list, and nothing for another session's job",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const loop = watchedLoop({ [J1]: "slow" });
        const seen = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* create(S1);
            yield* create(S2);
            const lists = yield* Queue.unbounded<Jobs>();
            yield* Effect.forkScoped(
              Stream.runForEach(yield* pending, (jobs) => Queue.offer(lists, jobs)),
            );
            const empty = yield* Queue.take(lists);
            yield* begin({ id: J1, session: S1, title: "bun test" });
            const running = yield* Queue.take(lists);
            yield* begin({ id: J3, session: S2, title: "other session" });
            yield* Effect.forkScoped(end({ id: J1, state: "failed", report: "2 tests fail" }));
            const reporting = yield* Queue.take(lists);
            yield* begin({ id: J2, session: S1, title: "bun lint" });
            const both = yield* Queue.take(lists);
            yield* end({ id: J2, state: "done", report: "clean" });
            const delivered = yield* Effect.repeat(Queue.take(lists), {
              until: (jobs) => jobs.length === 1,
            });
            const later = yield* Stream.runHead(yield* pending);
            return {
              empty,
              running,
              reporting: states(reporting),
              both: states(both),
              delivered: states(delivered),
              later: later._tag === "Some" ? states(later.value) : [],
            };
          }),
          { loop: loop.definition },
        );
        const undelivered = { id: J1, state: "failed" };
        expect(seen).toStrictEqual({
          empty: [],
          running: [
            {
              id: J1,
              session: S1,
              owner: "acme/worker",
              title: "bun test",
              cancel: "acme/worker/stop",
              state: "running",
              started: 0,
              start: 1,
              ended: null,
            },
          ],
          reporting: [undelivered],
          both: [undelivered, { id: J2, state: "running" }],
          delivered: [undelivered],
          later: [undelivered],
        });
      }).pipe(Effect.scoped),
  );

  it.effect("streams an empty list when the session's jobs are deleted with the session", () =>
    Effect.gen(function* () {
      const loop = watchedLoop({ [J1]: "before" });
      const seen = yield* asUi(
        yield* scriptedModels,
        Effect.gen(function* () {
          yield* create(S1);
          yield* begin({ id: J1, session: S1, title: "bun test" });
          yield* end({ id: J1, state: "done", report: "ok" });
          const lists = yield* Queue.unbounded<Jobs>();
          yield* Effect.forkScoped(
            Stream.runForEach(yield* pending, (jobs) => Queue.offer(lists, jobs)),
          );
          const before = yield* Queue.take(lists);
          yield* Actions.call(LoopApi.actions.archive, { session: S1, archived: true });
          yield* Actions.call(LoopApi.actions.delete, { session: S1 });
          return { before: states(before), after: states(yield* Queue.take(lists)) };
        }),
        { loop: loop.definition },
      );
      expect(seen).toStrictEqual({ before: [{ id: J1, state: "done" }], after: [] });
    }).pipe(Effect.scoped),
  );

  it.effect("misses no job that starts while the subscription starts", () =>
    Effect.gen(function* () {
      const models = yield* scriptedModels;
      const ids = Array.from({ length: 30 }, (_, n) =>
        JobId.make(`01KDVDP00000000000000000${String(n).padStart(2, "0")}`),
      );
      const shown = yield* asUi(
        models,
        Effect.gen(function* () {
          yield* create(S1);
          return yield* Effect.forEach(ids, (id, n) =>
            Effect.map(
              Effect.all(
                [
                  Effect.scoped(
                    Effect.flatMap(pending, (lists) =>
                      Stream.runHead(
                        Stream.filter(lists, (jobs) => jobs.some((job) => job.id === id)),
                      ),
                    ),
                  ),
                  Effect.andThen(
                    Effect.repeat(Effect.yieldNow, { times: n * 4 }),
                    begin({ id, session: S1, title: "bun test" }),
                  ),
                ],
                { concurrency: "unbounded" },
              ),
              ([found]) => found._tag,
            ),
          );
        }),
      );
      expect(shown).toStrictEqual(ids.map(() => "Some"));
    }).pipe(Effect.scoped, Effect.provideService(Scheduler.MaxOpsBeforeYield, 1)),
  );

  it.effect("gives a reader that falls behind the newest list, not each list in between", () =>
    Effect.gen(function* () {
      const models = yield* scriptedModels;
      const ids = Array.from({ length: 20 }, (_, n) =>
        JobId.make(`01KDVDP00000000000000000${String(n).padStart(2, "0")}`),
      );
      const read = yield* asUi(
        models,
        Effect.gen(function* () {
          yield* create(S1);
          const next = Effect.orDie(yield* Stream.toPull(yield* pending));
          const first = yield* next;
          for (const id of ids) {
            yield* begin({ id, session: S1, title: "bun test" });
            yield* settle;
          }
          const late: Array<Jobs> = [];
          while (late.at(-1)?.length !== ids.length) late.push(...(yield* next));
          return { first, late };
        }),
      );
      expect(read.first).toStrictEqual([[]]);
      expect(read.late.at(-1)?.map(({ id }) => id)).toStrictEqual(ids);
      expect(read.late.length).toBeLessThan(ids.length / 2);
    }).pipe(Effect.scoped),
  );
});
