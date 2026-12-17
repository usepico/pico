import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import {
  answer,
  asUi,
  callVia,
  R1,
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

describe("the spawned hook", () => {
  it.effect(
    "runs once per child, with the parent and the child, before the child has its prompt, and not for a later send",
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
            const first = yield* models.next(child);
            const before = recorder.spawned.length;
            yield* reply(first, text("ok"));
            yield* callVia(models, R1, "session_send", { child, prompt: "Again" });
            yield* answer(models, R1, text("好"));
            yield* answer(models, child, text("ok again"));
            yield* answer(models, R1, text("好"));
            yield* until(R1, runEnds(3));
            return { child, before };
          }),
          { more: [recorder.definition] },
        );
        expect(seen.before).toBe(1);
        expect(recorder.spawned).toStrictEqual([{ parent: R1, child: seen.child, inputs: 0 }]);
      }).pipe(Effect.scoped),
  );
});
