import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { until } from "@usepico/loop/testing";
import { answer, calls } from "@usepico/models/testing";
import type { SessionId } from "@usepico/transcript/api";
import {
  create,
  exists,
  nextRequest,
  S1,
  S2,
  asUi,
  scratchOf,
  scriptedModels,
  send,
  tempDir,
} from "../test/scratch.ts";

const naming = (dir: string, session: SessionId) =>
  expect.stringMatching(
    new RegExp(`^# Scratch directory\n${RegExp.escape(scratchOf(dir, session))}\n`, "u"),
  );

describe("the system part pico/scratch adds to a request", () => {
  it.effect(
    "names the session's own directory, which exists when the model gets the request, and is the same in the session's next request",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* create(S1);
            yield* create(S2);
            yield* send(S1);
            const first = yield* answer(models, calls("none", {}));
            const existed = yield* exists(scratchOf(dir, S1));
            yield* until(S1, (entries) => entries.some(({ kind }) => kind === "tool-result"));
            const second = yield* nextRequest(models);
            yield* send(S2);
            const other = yield* nextRequest(models);
            return { existed, systems: [first, second, other].map(({ input }) => input.system) };
          }),
        );
        expect(seen.existed).toBe(true);
        const [first, second, other] = seen.systems;
        expect(first).toStrictEqual([naming(dir, S1)]);
        expect(second).toStrictEqual(first);
        expect(other).toStrictEqual([naming(dir, S2)]);
      }).pipe(Effect.scoped),
  );
});
