import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Actions } from "@pico/kernel-api";
import { LoopApi } from "@pico/plugin-loop/api";
import { TranscriptApi } from "@pico/plugin-transcript/api";
import {
  asUi,
  dataDir,
  fable,
  gpt5,
  readAll,
  S1,
  S2,
  scriptedModels,
  shown,
} from "../test/loop.ts";

const { create } = LoopApi.actions;

describe("create", () => {
  it.effect(
    "answers Created and writes the model entry, then Exists without changing the model, and refuses a model outside the catalog",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          yield* dataDir,
          models,
          Effect.gen(function* () {
            const first = yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
            const after = shown(yield* readAll(S1));
            const again = yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: gpt5 });
            const unknown = yield* Effect.result(
              Actions.call(create, {
                id: S2,
                cwd: "/tmp/w",
                model: { provider: "nope", model: "xx" },
              }),
            );
            return {
              first,
              after,
              again,
              unchanged: shown(yield* readAll(S1)),
              unknown: unknown._tag === "Failure" ? unknown.failure.reason._tag : unknown.success,
              s2: yield* Actions.call(TranscriptApi.actions.session, { session: S2 }),
            };
          }),
        );
        const modelEntry = [{ kind: "model", key: "model", data: { model: fable } }];
        expect(seen).toStrictEqual({
          first: { _tag: "Created" },
          after: modelEntry,
          again: { _tag: "Exists" },
          unchanged: modelEntry,
          unknown: "Invalid",
          s2: null,
        });
      }).pipe(Effect.scoped),
  );

  it.effect("writes the model entry for a session that exists without one", () =>
    Effect.gen(function* () {
      const models = yield* scriptedModels;
      const seen = yield* asUi(
        yield* dataDir,
        models,
        Effect.gen(function* () {
          yield* Actions.call(TranscriptApi.actions.create, { id: S2, cwd: "/tmp/w" });
          const again = yield* Actions.call(create, { id: S2, cwd: "/tmp/w", model: fable });
          return { again, entries: shown(yield* readAll(S2)) };
        }),
      );
      expect(seen).toStrictEqual({
        again: { _tag: "Exists" },
        entries: [{ kind: "model", key: "model", data: { model: fable } }],
      });
    }).pipe(Effect.scoped),
  );
});
