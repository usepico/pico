import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { UiPlugin } from "@usepico/ui/client";

it.effect(
  "tells an empty list to a plugin in a window that gives none, and its key is pico/ui/LoadFailures",
  () =>
    Effect.gen(function* () {
      const failures = yield* UiPlugin.LoadFailures;
      expect(Option.getOrNull(yield* Stream.runHead(failures))).toStrictEqual([]);
      expect(UiPlugin.LoadFailures.key).toBe("pico/ui/LoadFailures");
    }),
);
