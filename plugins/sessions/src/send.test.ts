import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Actions } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import {
  answer,
  asUi,
  callVia,
  I2,
  inputsFrom,
  jobsOf,
  R1,
  readAll,
  reply,
  runEnds,
  scriptedModels,
  spawnedRecorder,
  spawnVia,
  started,
  tempDir,
  text,
  until,
} from "../test/sessions.ts";

describe("session_send", () => {
  it.effect(
    "to a busy child opens no job, and its runs report as one period; to an idle child it opens a new job that reports on its own; the spawned hook runs once per child, with the parent and the child, before the child has its prompt",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const recorder = spawnedRecorder();
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* started(R1, dir);
            const { child } = yield* spawnVia(models, R1, { prompt: "Say ok", cwd: dir });
            if (child === undefined) return yield* Effect.die("no child");
            yield* answer(models, R1, text("等着"));
            yield* until(R1, runEnds(1));
            const held = yield* models.next(child);
            const hooked = recorder.spawned.length;
            yield* Actions.call(LoopApi.actions.send, { session: R1, id: I2, text: "再加一句" });
            const busy = yield* callVia(models, R1, "session_send", {
              child,
              prompt: "Also say done",
            });
            yield* answer(models, R1, text("发了"));
            yield* until(R1, runEnds(2));
            const busyJobs = yield* jobsOf(R1);
            yield* reply(held, text("ok"));
            const second = yield* answer(models, child, text("done"));
            yield* until(child, runEnds(2));
            const idle = yield* callVia(models, R1, "session_send", {
              child,
              prompt: "One more",
            });
            yield* answer(models, R1, text("好"));
            yield* answer(models, child, text("more"));
            yield* answer(models, R1, text("收到"));
            yield* until(R1, runEnds(4));
            return {
              child,
              hooked,
              busy: busy.result,
              idle: idle.result,
              busyJobs,
              second: second.input,
              jobs: yield* jobsOf(R1),
              parent: yield* readAll(R1),
              childEntries: yield* readAll(child),
            };
          }),
          { more: [recorder.definition] },
        );
        const { child } = seen;
        expect(seen.hooked).toBe(1);
        expect(recorder.spawned).toStrictEqual([{ parent: R1, child, inputs: 0 }]);
        expect(seen.busy).toMatchObject({
          failed: false,
          text: `Sent to session ${child}. Its report arrives as a notice when it finishes.`,
        });
        expect(seen.busyJobs.jobs).toHaveLength(1);
        const kinds = seen.childEntries.map(({ seq, kind }) => ({ seq, kind }));
        const firstEnd = kinds.findIndex(({ kind }) => kind === "run-end");
        expect(kinds[firstEnd + 1]).toStrictEqual({
          seq: (kinds[firstEnd]?.seq ?? 0) + 1,
          kind: "run-start",
        });
        expect(seen.second.messages.at(-1)).toStrictEqual({
          role: "user",
          parts: [{ type: "text", text: "[from pico/sessions]\nAlso say done" }],
        });
        const reports = inputsFrom(seen.parent, "pico/jobs");
        const [first, later] = reports.map(({ key }) => key);
        expect(new Set(seen.jobs.jobs.map(({ id }) => id))).toStrictEqual(new Set([first, later]));
        expect(reports).toStrictEqual([
          {
            key: first,
            text: `job ${first} done: pico/sessions "${child}"\nSession ${child} finished 2 runs since its last report.\nRun 1 final reply:\nok\nRun 2 final reply:\ndone`,
          },
          {
            key: later,
            text: `job ${later} done: pico/sessions "${child}"\nSession ${child} finished 1 run since its last report.\nRun 1 final reply:\nmore`,
          },
        ]);
        expect(seen.busy).toMatchObject({ output: { _tag: "Sent" } });
        expect(seen.idle).toMatchObject({ output: { _tag: "Sent" } });
        expect(inputsFrom(seen.childEntries, "pico/sessions").map(({ key }) => key)).toStrictEqual([
          first,
          expect.any(String),
          later,
        ]);
      }).pipe(Effect.scoped),
  );
});
