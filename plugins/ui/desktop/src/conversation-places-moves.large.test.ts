import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { BuiltApp } from "../test/electron.ts";
import { newSpace, promise, settled } from "../test/layout-window.ts";
import { FirstParty } from "../test/pico.ts";
import { stepsRowWith, toolResultSeq } from "../test/steps-row.ts";
import {
  belowView,
  framesOf,
  recordFrames,
  reload,
  s1,
  rowsDrawn,
  scrollToSeq,
  scrollUp,
  setup,
  shownAt,
  spaceTitle,
  still,
  wheelBy,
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
    "keeps a place inside the row of a picture that loads late, and above it",
    () =>
      Effect.gen(function* () {
        const { window } = yield* setup;
        yield* scrollToSeq(window, 25);
        yield* wheelBy(window, 150);
        const left = yield* still(window);
        yield* Effect.sleep("600 millis");
        for (let round = 0; round < 3; round++) {
          yield* reload(window);
          yield* Effect.sleep("2 seconds");
          yield* shownAt(window, left);
        }
      }).pipe(Effect.scoped),
    400_000,
  );

  it.effect(
    "keeps the place after the view moved with Jump to latest, and keeps the end when a message came",
    () =>
      Effect.gen(function* () {
        const { window } = yield* setup;
        yield* scrollUp(window, 900);
        yield* promise(() => window.page.getByRole("button", { name: "Jump to latest" }).click());
        yield* settled(belowView(window), (below) => below <= 1, "20 seconds");
        yield* Effect.sleep("600 millis");
        yield* reload(window);
        yield* Effect.sleep("1 second");
        expect((yield* still(window)).scrollTop).toBe(0);
        yield* settled(belowView(window), (below) => below <= 1, "20 seconds");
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
