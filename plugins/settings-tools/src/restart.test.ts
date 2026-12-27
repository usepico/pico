import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import { runEnds, until } from "@usepico/loop/testing";
import {
  answersOf,
  ask,
  closing,
  S1,
  tempDir,
  valueOf,
  via,
  volume,
  withKernel,
} from "../test/pico.ts";

const noResultText =
  "no result was recorded for this call, so it may have taken effect. Check before running it again.";

// Stops pico while the model's call of the tool is running, then starts pico again, whose model
// only answers. Returns what the call gave the model, and the volume the second pico has.
const cutBy = (tool: string, args: Parameters<typeof via>[2], hang: "define" | "check") =>
  Effect.gen(function* () {
    const dir = yield* tempDir;
    yield* withKernel(
      dir,
      [via("c1", tool, args)],
      (hung) => Effect.andThen(ask("go"), Deferred.await(hung)),
      { hang },
    );
    const { result } = yield* withKernel(dir, [closing], () =>
      Effect.gen(function* () {
        const entries = yield* until(S1, runEnds(1));
        return { entries, volume: yield* valueOf(volume.key) };
      }),
    );
    return {
      answers: answersOf(result.entries).map(({ failed, text }) => ({ failed, text })),
      volume: result.volume,
    };
  });

describe("a restart during a settings tool", () => {
  it.effect("gives the model the listing for settings_list", () =>
    Effect.gen(function* () {
      const seen = yield* cutBy("settings_list", {}, "define");
      expect(seen.answers).toHaveLength(1);
      expect(seen.answers[0]?.failed).toBe(false);
      expect(seen.answers[0]?.text).toMatch(/^acme\/dial\/volume: Volume\n/u);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "tells the model for settings_save that no result was recorded, and saves nothing",
    () =>
      Effect.gen(function* () {
        const seen = yield* cutBy("settings_save", { set: { [volume.key]: 3 } }, "check");
        expect(seen.answers).toStrictEqual([{ failed: true, text: noResultText }]);
        expect(seen.volume).toBe(5);
      }).pipe(Effect.scoped),
  );
});
