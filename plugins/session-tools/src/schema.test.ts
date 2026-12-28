import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Actions } from "@usepico/kernel-api";
import { ToolsApi } from "@usepico/tools/api";
import { asUi, R1, scriptedModels, started, tempDir } from "../test/session-tools.ts";

describe("the tool session_spawn", () => {
  it.effect(
    "tells the model the parameters it can give, with title required and model left out unless the user asks",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const found = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* started(R1, dir);
            return yield* Actions.call(ToolsApi.actions.search, {
              session: R1,
              cwd: dir,
              query: "session_spawn",
            });
          }),
        );
        const [spawn] = found;
        expect(spawn?.name).toBe("session_spawn");
        expect(spawn?.description).toContain("leave it out otherwise and the child gets yours");
        expect(spawn?.input).toMatchObject({
          required: ["prompt", "cwd", "title"],
          properties: { title: {}, profile: {}, model: {}, prompt: {}, cwd: {} },
        });
        expect(Object.keys(spawn?.input.properties ?? {})).not.toContain("session");
        expect(spawn?.input.properties).not.toHaveProperty("model.$ref");
        expect(spawn?.input).not.toHaveProperty("$defs");
        expect(spawn?.input.properties).toMatchObject({
          model: {
            type: "object",
            properties: { provider: {}, model: {}, effort: {} },
            description: expect.stringContaining("model"),
          },
        });
      }).pipe(Effect.scoped),
  );
});
