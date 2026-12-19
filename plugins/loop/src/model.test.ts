import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Actions } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { asUi, fable, gpt5, I1, S1, S2, scriptedModels } from "../test/loop.ts";

const { create, model } = LoopApi.actions;

describe("model", () => {
  it.effect("answers the model create stored for each session, also once runs wrote entries", () =>
    Effect.gen(function* () {
      const models = yield* scriptedModels;
      const seen = yield* asUi(
        models,
        Effect.gen(function* () {
          yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
          yield* Actions.call(create, { id: S2, cwd: "/tmp/w", model: gpt5 });
          yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: gpt5 });
          yield* Actions.call(LoopApi.actions.send, { session: S1, id: I1, text: "hi" });
          return {
            first: yield* Actions.call(model, { session: S1 }),
            second: yield* Actions.call(model, { session: S2 }),
          };
        }),
      );
      expect(seen).toStrictEqual({ first: { model: fable }, second: { model: gpt5 } });
    }).pipe(Effect.scoped),
  );
});
