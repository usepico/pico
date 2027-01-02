import * as Effect from "effect/Effect";
import { Hooks } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { ToolCallId, ToolName } from "@usepico/models/api";
import { scriptedModels } from "@usepico/models/testing";
import { answer, asUi, nextRequest, runEnds, S1, started, tempDir, text, until } from "./loop.ts";

export const resumeRuns = LoopApi.hooks["resume-runs"];

export const pausing = Hooks.on(resumeRuns, () => Effect.succeed({ resume: false }), {
  stage: "extend",
});

export const kinds = (entries: ReadonlyArray<{ readonly kind: string }>) =>
  entries.map(({ kind }) => kind);

export const openRun = Effect.gen(function* () {
  const dir = yield* tempDir;
  const models = yield* scriptedModels;
  yield* asUi(models, Effect.andThen(started, nextRequest(models)), { dir });
  return dir;
});

export const idleSession = Effect.gen(function* () {
  const dir = yield* tempDir;
  const models = yield* scriptedModels;
  yield* asUi(
    models,
    Effect.gen(function* () {
      yield* started;
      yield* answer(models, text("好的"));
      yield* until(S1, runEnds(1));
    }),
    { dir },
  );
  return dir;
});

export const callOf = (id: string, name: string) =>
  ({ type: "call", id: ToolCallId.make(id), name: ToolName.make(name), input: {} }) as const;
