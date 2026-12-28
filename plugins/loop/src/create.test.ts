import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Actions } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { TranscriptApi } from "@usepico/transcript/api";
import { asUi, fable, gpt5, I1, readAll, S1, S2, scriptedModels, shown } from "../test/loop.ts";

const { create, model } = LoopApi.actions;

describe("create", () => {
  it.effect(
    "answers Created and writes the model entry, then Exists without changing the model, and writes the model entry for a session that exists without one; model answers each session's model, also once runs wrote entries",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          models,
          Effect.gen(function* () {
            const first = yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
            const after = shown(yield* readAll(S1));
            const again = yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: gpt5 });
            yield* Actions.call(TranscriptApi.actions.create, { id: S2, cwd: "/tmp/w" });
            const bare = yield* Actions.call(create, { id: S2, cwd: "/tmp/w", model: gpt5 });
            yield* Actions.call(LoopApi.actions.send, { session: S1, id: I1, text: "hi" });
            return {
              first,
              after,
              again,
              bare,
              s2: shown(yield* readAll(S2)),
              models: [
                yield* Actions.call(model, { session: S1 }),
                yield* Actions.call(model, { session: S2 }),
              ],
            };
          }),
        );
        const modelEntry = (model: typeof fable) => [
          { kind: "model", key: "model", data: { model } },
        ];
        expect(seen).toStrictEqual({
          first: { _tag: "Created" },
          after: modelEntry(fable),
          again: { _tag: "Exists" },
          bare: { _tag: "Exists" },
          s2: modelEntry(gpt5),
          models: [{ model: fable }, { model: gpt5 }],
        });
      }).pipe(Effect.scoped),
  );

  it.effect("answers Deleted, writing no model entry, for the id of a deleted session", () =>
    Effect.gen(function* () {
      const models = yield* scriptedModels;
      const seen = yield* asUi(
        models,
        Effect.gen(function* () {
          yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
          yield* Actions.call(TranscriptApi.actions.delete, { session: S1 });
          return {
            again: yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: gpt5 }),
            entries: yield* readAll(S1),
            session: yield* Actions.call(TranscriptApi.actions.session, { session: S1 }),
          };
        }),
      );
      expect(seen).toStrictEqual({ again: { _tag: "Deleted" }, entries: [], session: null });
    }).pipe(Effect.scoped),
  );
});
