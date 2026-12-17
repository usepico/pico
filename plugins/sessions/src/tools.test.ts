import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { sessions } from "@usepico/sessions";
import { asUi, R1, scriptedModels, started, tempDir, toolNames } from "../test/sessions.ts";

describe("pico/sessions", () => {
  it("requires only pico/loop, pico/jobs and pico/transcript", () => {
    expect(sessions.requires.map(({ name }) => name).toSorted()).toStrictEqual([
      "pico/jobs",
      "pico/loop",
      "pico/transcript",
    ]);
  });

  it.effect("shows the model session_spawn and session_send while on, and neither while off", () =>
    Effect.gen(function* () {
      const tools = (on: boolean) =>
        Effect.gen(function* () {
          const dir = yield* tempDir;
          const models = yield* scriptedModels;
          return yield* asUi(
            dir,
            models,
            Effect.andThen(started(R1, dir), Effect.map(models.next(R1), toolNames)),
            { sessions: on },
          );
        });
      const on = yield* tools(true);
      const off = yield* tools(false);
      expect(on).toEqual(expect.arrayContaining(["session_spawn", "session_send", "jobs"]));
      expect(off).toEqual(expect.arrayContaining(["jobs", "wait", "cancel"]));
      expect(off.filter((name) => name.startsWith("session_"))).toStrictEqual([]);
    }).pipe(Effect.scoped),
  );
});
