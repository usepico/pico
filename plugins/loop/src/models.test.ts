import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Actions } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { TranscriptApi } from "@usepico/transcript/api";
import { modelsPlugin } from "@usepico/models";
import { fakeAnthropic } from "@usepico/models/testing";
import { asUi, fable, readAll, S1, S2, S9, scriptedModels, shown, tempDir } from "../test/loop.ts";

describe("with the real pico/models", () => {
  it.effect(
    "create refuses, naming why and creating no session, a model pico/models/check refuses",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = {
          definition: modelsPlugin({ fetch: fakeAnthropic([]).fetch }),
          settings: { authFile: `${dir}/missing/agent.db` },
        };
        const seen = yield* asUi(
          models,
          Effect.gen(function* () {
            const refused = yield* Effect.result(
              Actions.call(LoopApi.actions.create, {
                id: S2,
                cwd: "/tmp/w",
                model: { provider: "nope", model: "xx" },
              }),
            );
            return {
              reason: refused._tag === "Failure" ? refused.failure.reason : refused.success,
              session: yield* Actions.call(TranscriptApi.actions.session, { session: S2 }),
            };
          }),
          { dir },
        );
        expect(seen).toStrictEqual({
          reason: expect.objectContaining({
            _tag: "Failed",
            message: "the model catalog has no provider nope",
          }),
          session: null,
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "set-model fails with check's message for a model pico/models/check refuses, also when the session does not exist, and the session keeps its model",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        yield* asUi(
          yield* scriptedModels,
          Actions.call(LoopApi.actions.create, { id: S1, cwd: "/tmp/w", model: fable }),
          { dir },
        );
        const models = {
          definition: modelsPlugin({ fetch: fakeAnthropic([]).fetch }),
          settings: { authFile: `${dir}/missing/agent.db` },
        };
        const seen = yield* asUi(
          models,
          Effect.gen(function* () {
            const refused = (session: typeof S1) =>
              Effect.map(
                Effect.result(
                  Actions.call(LoopApi.actions["set-model"], {
                    session,
                    model: { provider: "nope", model: "xx" },
                  }),
                ),
                (answer) =>
                  answer._tag === "Failure" ? answer.failure.reason.message : answer.success,
              );
            return {
              known: yield* refused(S1),
              unknown: yield* refused(S9),
              model: yield* Actions.call(LoopApi.actions.model, { session: S1 }),
              entries: shown(yield* readAll(S1)),
            };
          }),
          { dir },
        );
        expect(seen).toStrictEqual({
          known: "the model catalog has no provider nope",
          unknown: "the model catalog has no provider nope",
          model: { model: fable },
          entries: [{ kind: "model", key: "model", data: { model: fable } }],
        });
      }).pipe(Effect.scoped),
  );
});
