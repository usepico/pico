import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import type { SessionId } from "@usepico/transcript/api";
import {
  answer,
  asUi,
  callVia,
  failingNotify,
  inputsFrom,
  jobsOf,
  R1,
  readAll,
  runEnds,
  scriptedModels,
  settle,
  spawnVia,
  started,
  tempDir,
  text,
  until,
} from "../test/sessions.ts";

describe("pico/sessions across a restart", () => {
  it.effect(
    "reports a child that was busy when pico stopped once it finishes, and once only after later restarts",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const child = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* started(R1, dir);
            const { child } = yield* spawnVia(models, R1, { prompt: "Say ok", cwd: dir });
            if (child === undefined) return yield* Effect.die("no child");
            yield* answer(models, R1, text("等着"));
            yield* until(R1, runEnds(1));
            yield* models.next(child);
            return child;
          }),
        );
        const again = yield* scriptedModels;
        const first = yield* asUi(
          dir,
          again,
          Effect.gen(function* () {
            yield* answer(again, child, text("ok"));
            yield* answer(again, R1, text("好"));
            return yield* until(R1, runEnds(2));
          }),
        );
        const third = yield* scriptedModels;
        const later = yield* asUi(
          dir,
          third,
          Effect.gen(function* () {
            yield* settle;
            return { parent: yield* readAll(R1), jobs: yield* jobsOf(R1) };
          }),
        );
        const [report] = inputsFrom(first, "pico/jobs");
        expect(report?.text).toBe(
          `job ${report?.key} done: pico/sessions "${child}"\nSession ${child} finished 1 run since its last report.\nRun 1 final reply:\nok`,
        );
        expect(inputsFrom(later.parent, "pico/jobs")).toStrictEqual([report]);
        expect(later.jobs.jobs.map(({ id, state }) => ({ id, state }))).toStrictEqual([
          { id: report?.key, state: "done" },
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "delivers a prompt that pico stopped before delivering at the next start, once, and the child reports once",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const stopped = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* started(R1, dir);
            const { result } = yield* callVia(models, R1, "session_spawn", {
              prompt: "Say ok",
              cwd: dir,
            });
            return { result, jobs: yield* jobsOf(R1) };
          }),
          { loop: failingNotify("pico/sessions") },
        );
        const [job] = stopped.jobs.jobs;
        const child = job?.title as SessionId;
        const again = yield* scriptedModels;
        const seen = yield* asUi(
          dir,
          again,
          Effect.gen(function* () {
            const first = yield* answer(again, child, text("ok"));
            yield* answer(again, R1, text("好"));
            yield* answer(again, R1, text("好"));
            const parent = yield* until(
              R1,
              (entries) => inputsFrom(entries, "pico/jobs").length > 0 && runEnds(2)(entries),
            );
            return { first: first.input, parent, childEntries: yield* readAll(child) };
          }),
        );
        expect(stopped.result).toMatchObject({ failed: true });
        expect(job?.state).toBe("running");
        expect(inputsFrom(seen.childEntries, "pico/sessions")).toStrictEqual([
          { key: job?.id, text: "Say ok" },
        ]);
        expect(seen.first.messages).toStrictEqual([
          { role: "user", parts: [{ type: "text", text: "[from pico/sessions]\nSay ok" }] },
        ]);
        expect(inputsFrom(seen.parent, "pico/jobs").map(({ key }) => key)).toStrictEqual([job?.id]);
      }).pipe(Effect.scoped),
  );
});
