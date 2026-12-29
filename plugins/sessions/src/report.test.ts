import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Actions } from "@usepico/kernel-api";
import { JobsApi } from "@usepico/jobs/api";
import { LoopApi } from "@usepico/loop/api";
import { replyWith } from "@usepico/models/testing";
import { type SessionId, TranscriptApi } from "@usepico/transcript/api";
import {
  answer,
  asUi,
  calls,
  callVia,
  eventually,
  I2,
  inputsFrom,
  jobsOf,
  R1,
  readAll,
  refuse,
  reply,
  runEnds,
  scriptedModels,
  sendDirectly,
  spawnVia,
  started,
  tempDir,
  text,
  until,
  W1,
  WorkApi,
} from "../test/sessions.ts";

const rewind = (session: SessionId) =>
  Actions.call(TranscriptApi.actions.write, {
    session,
    entries: [{ kind: "rewind", data: { to: 1 } }],
  });

describe("the reports of a child session", () => {
  it.effect(
    "come one per busy period, so a child woken by its own job's notice reports again, and end failed with the error when the child's run fails; entries of other plugins change no report",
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
            yield* rewind(child);
            yield* Actions.call(WorkApi.actions.begin, { id: W1, session: child });
            yield* reply(first, text("The tests run as a job; I wait for it."));
            yield* answer(models, R1, text("好"));
            yield* until(R1, runEnds(2));
            yield* Actions.call(WorkApi.actions.end, { id: W1, report: "2 tests fail" });
            const woken = yield* models.next(child);
            const busy = yield* eventually(jobsOf(R1), ({ jobs }) =>
              jobs.some(({ state }) => state === "running"),
            );
            yield* rewind(child);
            yield* refuse(woken, "overloaded");
            yield* answer(models, R1, text("好"));
            yield* sendDirectly({ child, prompt: "Try again", session: R1 });
            const retry = yield* models.next(child);
            yield* Actions.call(LoopApi.actions.send, { session: child, id: I2, text: "继续" });
            yield* reply(retry, text(""));
            yield* reply(
              yield* models.next(child),
              replyWith([...text("2 tests fail.").content, ...calls("read", {}).content]),
            );
            for (let turn = 2; turn < 203; turn += 1)
              yield* answer(models, child, calls("read", {}, `call_${turn}`));
            yield* refuse(yield* models.next(child), "overloaded");
            yield* answer(models, R1, text("好"));
            return {
              child,
              busy,
              parent: yield* until(R1, runEnds(4)),
              jobs: yield* jobsOf(R1),
            };
          }),
        );
        const { child } = seen;
        expect(seen.busy.jobs.map(({ state }) => state)).toStrictEqual(["running", "done"]);
        const reports = inputsFrom(seen.parent, "pico/jobs");
        expect(reports.map(({ text }) => text)).toStrictEqual([
          `"${child}" done (pico/sessions, job ${reports[0]?.key})\nSession ${child} finished 1 run since its last report.\nRun 1 final reply:\nThe tests run as a job; I wait for it.`,
          `"${child}" failed (pico/sessions, job ${reports[1]?.key})\nSession ${child} finished 1 run since its last report.\nRun 1 failed: overloaded`,
          `"${child}" failed (pico/sessions, job ${reports[2]?.key})\nSession ${child} finished 2 runs since its last report.\nRun 1 ended without a reply.\nRun 2 failed: overloaded\nIts last reply:\n2 tests fail.`,
        ]);
        expect(seen.jobs.jobs.map(({ state }) => state).toSorted()).toStrictEqual([
          "done",
          "failed",
          "failed",
        ]);
      }).pipe(Effect.scoped),
    30_000,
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
        const report = `"${child}" cancelled (pico/sessions, job ${job})\nSession ${child} finished 1 run since its last report.\nRun 1 was interrupted.`;
        expect(inputsFrom(seen.parent, "pico/jobs")).toStrictEqual([{ key: job, text: report }]);
        expect(seen.after.messages.at(-1)).toStrictEqual({
          role: "user",
          parts: [{ type: "text", text: `[from pico/jobs]\n${report}` }],
        });
      }).pipe(Effect.scoped),
  );
});
