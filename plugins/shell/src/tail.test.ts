import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { Actions } from "@usepico/kernel-api";
import { JobId } from "@usepico/jobs/api";
import { ShellApi } from "@usepico/shell/api";
import { liveLines, liveWidth } from "@usepico/shell/limits";
import { asUi, scriptedModels, tempDir } from "../test/shell.ts";

describe("pico/shell/tail", () => {
  it.effect("ends at once without an item for a job that no running command has", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const items = yield* asUi(
        dir,
        yield* scriptedModels,
        Effect.gen(function* () {
          const stream = yield* Actions.subscribe(ShellApi.actions.tail, {
            job: JobId.make("01KDVDNAZ9GMVY4WD7SY5WW000"),
          });
          return yield* Stream.runCollect(stream);
        }),
      );
      expect(items).toStrictEqual([]);
    }).pipe(Effect.scoped),
  );

  it("tells the model the number of lines and the width it gets", () => {
    expect(ShellApi.actions.tail.description).toContain(`the last ${liveLines} lines`);
    expect(ShellApi.actions.tail.description).toContain(`cut to ${liveWidth} characters`);
  });
});
