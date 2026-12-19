import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Actions } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { TranscriptApi } from "@usepico/transcript/api";
import { modelsPlugin } from "@usepico/models";
import { fakeAnthropic } from "@usepico/models/testing";
import { asUi, S2, tempDir } from "../test/loop.ts";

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
});
