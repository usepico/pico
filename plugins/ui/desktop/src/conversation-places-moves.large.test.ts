import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { BuiltApp } from "../test/electron.ts";
import { newSpace, promise, settled } from "../test/layout-window.ts";
import { FirstParty } from "../test/pico.ts";
import { stepsRowWith, toolResultSeq } from "../test/steps-row.ts";
import {
  append,
  belowView,
  framesOf,
  recordFrames,
  reload,
  s1,
  rowsDrawn,
  scrollerOf,
  scrollToSeq,
  scrollUp,
  setup,
  shownAt,
  spaceTitle,
  still,
  turns,
} from "../test/conversation-places-window.ts";

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "8 minutes",
})("where a conversation is after the view moved without a wheel", (it) => {
  it.effect(
    "shows no frame at the end before the place after a reload",
    () =>
      Effect.gen(function* () {
        const { window } = yield* setup;
        yield* recordFrames(window);
        const left = yield* scrollUp(window, 900);
        yield* Effect.sleep("600 millis");
        for (let round = 0; round < 5; round++) {
          yield* reload(window);
          yield* shownAt(window, left);
          const frames = yield* framesOf(window);
          expect(frames.length).toBeGreaterThan(3);
          expect(frames.filter((top) => top > -50)).toStrictEqual([]);
        }
      }).pipe(Effect.scoped),
    400_000,
  );

  it.effect(
    "restores the place, and after Jump to latest keeps the end through a reload and follows a message that comes then",
    () =>
      Effect.gen(function* () {
        const ctx = yield* setup;
        const { window } = ctx;
        const left = yield* scrollUp(window, 900);
        yield* Effect.sleep("600 millis");
        yield* reload(window);
        yield* shownAt(window, left);
        yield* promise(() => window.page.getByRole("button", { name: "Jump to latest" }).click());
        yield* settled(belowView(window), (below) => below <= 1, "20 seconds");
        yield* Effect.sleep("600 millis");
        yield* reload(window);
        yield* Effect.sleep("1 second");
        expect((yield* still(window)).scrollTop).toBe(0);
        yield* settled(belowView(window), (below) => below <= 1, "20 seconds");
        yield* append(ctx, turns, 1);
        yield* promise(() =>
          scrollerOf(window).getByText(`Answer ${turns}`, { exact: true }).waitFor(),
        );
        yield* settled(belowView(window), (below) => below <= 1, "20 seconds");
        expect(yield* belowView(window)).toBeLessThanOrEqual(1);
      }).pipe(Effect.scoped),
    400_000,
  );

  it.effect(
    "keeps the place after a step button opened its detail",
    () =>
      Effect.gen(function* () {
        const { window, script } = yield* setup;
        const seq = yield* toolResultSeq(script, s1, 6);
        yield* scrollToSeq(window, seq);
        const button = stepsRowWith(window, seq).locator('button[aria-expanded="false"]');
        yield* promise(() => button.scrollIntoViewIfNeeded());
        yield* promise(() => button.click());
        yield* Effect.sleep("1500 millis");
        const left = yield* still(window);
        yield* reload(window);
        yield* shownAt(window, left);
      }).pipe(Effect.scoped),
    400_000,
  );

  it.effect(
    "is at its place when its Space is shown after a reload that found another Space shown",
    () =>
      Effect.gen(function* () {
        const { window } = yield* setup;
        const left = yield* scrollUp(window, 900);
        yield* Effect.sleep("600 millis");
        yield* newSpace(window);
        yield* Effect.sleep("500 millis");
        yield* promise(() => window.page.reload());
        yield* Effect.sleep("2 seconds");
        yield* promise(() => spaceTitle(window, 1).click());
        yield* rowsDrawn(window);
        yield* shownAt(window, left);
      }).pipe(Effect.scoped),
    400_000,
  );
});
