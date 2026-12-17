import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Actions } from "@usepico/kernel-api";
import { JobsApi } from "@usepico/jobs/api";
import {
  answer,
  asUi,
  callVia,
  eventually,
  inputsFrom,
  jobsOf,
  R1,
  readAll,
  refuse,
  reply,
  runEnds,
  scriptedModels,
  spawnVia,
  started,
  tempDir,
  text,
  until,
  W1,
  WorkApi,
} from "../test/sessions.ts";

describe("the reports of a child session", () => {
  it.effect(
    "come one per busy period, so a child woken by its own job's notice reports again",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* started(R1, dir);
            const { child } = yield* spawnVia(models, R1, { prompt: "Run the tests", cwd: dir });
            if (child === undefined) return yield* Effect.die("no child");
            yield* answer(models, R1, text("等着"));
            const first = yield* models.next(child);
            yield* Actions.call(WorkApi.actions.begin, { id: W1, session: child });
            yield* reply(first, text("The tests run as a job; I wait for it."));
            yield* answer(models, R1, text("好"));
            yield* until(R1, runEnds(2));
            yield* Actions.call(WorkApi.actions.end, { id: W1, report: "2 tests fail" });
            const woken = yield* models.next(child);
            const busy = yield* eventually(jobsOf(R1), ({ jobs }) =>
              jobs.some(({ state }) => state === "running"),
            );
            yield* reply(woken, text("2 tests fail: a.test.ts, b.test.ts"));
            yield* answer(models, R1, text("好"));
            return {
              child,
              busy,
              parent: yield* until(R1, runEnds(3)),
              jobs: yield* jobsOf(R1),
            };
          }),
        );
        const { child } = seen;
        expect(seen.busy.jobs.map(({ state }) => state)).toStrictEqual(["running", "done"]);
        const reports = inputsFrom(seen.parent, "pico/jobs");
        expect(reports.map(({ text }) => text)).toStrictEqual([
          `job ${reports[0]?.key} done: pico/sessions "${child}"\nSession ${child} finished 1 run since its last report.\nRun 1 final reply:\nThe tests run as a job; I wait for it.`,
          `job ${reports[1]?.key} done: pico/sessions "${child}"\nSession ${child} finished 1 run since its last report.\nRun 1 final reply:\n2 tests fail: a.test.ts, b.test.ts`,
        ]);
        expect(seen.jobs.jobs).toHaveLength(2);
      }).pipe(Effect.scoped),
  );

  it.effect("end failed with the error when the child's run fails", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const models = yield* scriptedModels;
      const seen = yield* asUi(
        dir,
        models,
        Effect.gen(function* () {
          yield* started(R1, dir);
          const { child } = yield* spawnVia(models, R1, { prompt: "Say ok", cwd: dir });
          if (child === undefined) return yield* Effect.die("no child");
          yield* answer(models, R1, text("等着"));
          yield* Effect.flatMap(models.next(child), (request) => refuse(request, "overloaded"));
          yield* answer(models, R1, text("好"));
          return { child, parent: yield* until(R1, runEnds(2)), jobs: yield* jobsOf(R1) };
        }),
      );
      const [report] = inputsFrom(seen.parent, "pico/jobs");
      expect(report?.text).toBe(
        `job ${report?.key} failed: pico/sessions "${seen.child}"\nSession ${seen.child} finished 1 run since its last report.\nRun 1 failed: overloaded`,
      );
      expect(seen.jobs.jobs.map(({ state }) => state)).toStrictEqual(["failed"]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "end cancelled when the parent cancels the job: the child's run ends Interrupted and the report says so",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* started(R1, dir);
            const { child, result } = yield* spawnVia(models, R1, {
              prompt: "Say ok",
              cwd: dir,
            });
            if (child === undefined) return yield* Effect.die("no child");
            yield* models.next(child);
            const [job] = (yield* jobsOf(R1)).jobs;
            if (job === undefined) return yield* Effect.die("no job");
            const cancel = yield* callVia(models, R1, "cancel", { job: job.id });
            const after = yield* answer(models, R1, text("取消了"));
            return {
              child,
              job: job.id,
              result,
              cancel: cancel.result,
              after: after.input,
              childEntries: yield* until(child, runEnds(1)),
              jobs: yield* Actions.call(JobsApi.actions.list, { session: R1 }),
              parent: yield* readAll(R1),
            };
          }),
        );
        const { child, job } = seen;
        expect(seen.cancel).toMatchObject({
          failed: false,
          text: `Job ${job} ended cancelled; its report follows this result.`,
        });
        expect(seen.childEntries.at(-1)).toMatchObject({
          kind: "run-end",
          data: { _tag: "Interrupted" },
        });
        expect(seen.jobs.jobs.map(({ state }) => state)).toStrictEqual(["cancelled"]);
        const report = `job ${job} cancelled: pico/sessions "${child}"\nSession ${child} finished 1 run since its last report.\nRun 1 was interrupted.`;
        expect(inputsFrom(seen.parent, "pico/jobs")).toStrictEqual([{ key: job, text: report }]);
        expect(seen.after.messages.at(-1)).toStrictEqual({
          role: "user",
          parts: [{ type: "text", text: `[from pico/jobs]\n${report}` }],
        });
      }).pipe(Effect.scoped),
  );
});
