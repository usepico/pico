import { describe, expect, it } from "@effect/vitest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Scheduler from "effect/Scheduler";
import * as TestClock from "effect/testing/TestClock";
import { Actions } from "@pico/kernel-api";
import { JobId, JobsApi } from "@pico/plugin-jobs/api";
import {
  asUi,
  begin,
  calls,
  create,
  dataDir,
  end,
  J1,
  J2,
  J3,
  nextRequest,
  reply,
  result,
  S1,
  S2,
  scriptedModels,
  started,
} from "../test/jobs.ts";

const fieldsOf = (input: Readonly<Record<string, unknown>>) => ({
  properties: Object.keys(Object(input["properties"])),
  required: input["required"] ?? [],
});

describe("jobs", () => {
  it.effect(
    "the model sees jobs, wait and cancel with no session field, and jobs lists this session's jobs only, running first",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          yield* dataDir,
          models,
          Effect.gen(function* () {
            yield* create(S2);
            yield* begin({ id: J3, session: S2, title: "other session" });
            yield* started();
            const first = yield* nextRequest(models);
            yield* begin({ id: J2, session: S1, title: "bun lint" });
            yield* TestClock.adjust(Duration.seconds(2));
            yield* begin({ id: J1, session: S1, title: "bun test" });
            yield* TestClock.adjust(Duration.seconds(3));
            yield* end({ id: J2, state: "done", report: "clean" });
            yield* TestClock.adjust(Duration.seconds(65));
            yield* reply(first, calls("jobs", {}));
            return { first, next: yield* nextRequest(models) };
          }),
        );
        const tools = (seen.first.input.tools ?? []).filter(({ name }) =>
          ["jobs", "wait", "cancel"].includes(name),
        );
        expect(
          Object.fromEntries(tools.map(({ name, input }) => [name, fieldsOf(input)])),
        ).toStrictEqual({
          jobs: { properties: [], required: [] },
          wait: { properties: ["timeout"], required: [] },
          cancel: { properties: ["job"], required: ["job"] },
        });
        expect(seen.next.input.messages.find(({ role }) => role === "result")).toStrictEqual(
          result(
            [
              `${J1}  running  acme/worker "bun test"  running for 1m 8s`,
              `${J2}  done  acme/worker "bun lint"  ran 5s`,
            ].join("\n"),
            false,
            "call_1",
          ),
        );
      }).pipe(Effect.scoped),
  );

  it.effect(
    "lists every running job and the 20 jobs that ended last, newest first, and says how many older ones it leaves out",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const id = (n: number) =>
          JobId.make(`01KDVDP00000000000000000${String(n).padStart(2, "0")}`);
        const seen = yield* asUi(
          yield* dataDir,
          models,
          Effect.gen(function* () {
            yield* create(S1);
            const empty = yield* Actions.call(JobsApi.actions.list, { session: S1 });
            for (let n = 1; n <= 22; n++) {
              yield* begin({ id: id(n), session: S1, title: `job ${n}` });
              yield* TestClock.adjust(Duration.seconds(1));
              yield* end({ id: id(n), state: "done", report: "ok" });
            }
            yield* begin({ id: id(23), session: S1, title: "job 23" });
            return { empty, full: yield* Actions.call(JobsApi.actions.list, { session: S1 }) };
          }),
        );
        expect(seen.empty).toStrictEqual({ jobs: [], older: 0, text: "This session has no jobs." });
        expect(seen.full.jobs.map(({ title }) => title)).toStrictEqual([
          "job 23",
          ...Array.from({ length: 20 }, (_, at) => `job ${22 - at}`),
        ]);
        expect(seen.full.older).toBe(2);
        expect(seen.full.text.split("\n").at(-1)).toBe("2 older ended jobs are not shown.");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "a job that ends while jobs reads the list shows once, and counts as no hidden job",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const ids = Array.from({ length: 10 }, (_, n) =>
          JobId.make(`01KDVDP00000000000000000${String(n).padStart(2, "0")}`),
        );
        const lists = yield* asUi(
          yield* dataDir,
          models,
          Effect.gen(function* () {
            yield* create(S1);
            for (const id of ids) yield* begin({ id, session: S1, title: "bun test" });
            return yield* Effect.forEach(ids, (id, n) =>
              Effect.map(
                Effect.all(
                  [
                    end({ id, state: "done", report: "ok" }),
                    Effect.andThen(
                      Effect.repeat(Effect.yieldNow, { times: n }),
                      Actions.call(JobsApi.actions.list, { session: S1 }),
                    ),
                  ],
                  { concurrency: "unbounded" },
                ),
                ([, listed]) => ({
                  ids: listed.jobs.map((job) => job.id).sort(),
                  older: listed.older,
                }),
              ),
            );
          }),
        );
        expect(lists).toStrictEqual(ids.map(() => ({ ids: [...ids].sort(), older: 0 })));
      }).pipe(Effect.scoped, Effect.provideService(Scheduler.MaxOpsBeforeYield, 1)),
  );
});
