// @effect-diagnostics globalTimers:off
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { BuiltApp, quit } from "../test/electron.ts";
import { panels, promise, settled } from "../test/layout-window.ts";
import { FirstParty } from "../test/pico.ts";
import { damageStoredPlaces, storedRows } from "../test/stored-places.ts";
import {
  append,
  belowView,
  reload,
  rowsDrawn,
  scrollerOf,
  scrollUp,
  setup,
  shownAt,
  still,
  turns,
} from "../test/conversation-places-window.ts";

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "8 minutes",
})("the place a conversation stores and reads", (it) => {
  it.effect(
    "leaves the stored place as it was after five reloads in a row with no scroll",
    () =>
      Effect.gen(function* () {
        const ctx = yield* setup;
        const left = yield* scrollUp(ctx.window, 900);
        yield* Effect.sleep("1 second");
        yield* quit(ctx.window);
        const before = yield* storedRows(ctx.userData);
        expect(before.length).toBeGreaterThan(0);
        const window = yield* ctx.launch();
        yield* settled(panels(window), (shown) => shown.length === 2, "20 seconds");
        yield* rowsDrawn(window);
        yield* shownAt(window, left);
        for (let round = 0; round < 5; round++) {
          yield* reload(window);
          yield* shownAt(window, left);
        }
        yield* Effect.sleep("1 second");
        yield* quit(window);
        expect(yield* storedRows(ctx.userData)).toStrictEqual(before);
      }).pipe(Effect.scoped),
    400_000,
  );

  it.effect(
    "opens at its end, with rows drawn, when the stored place does not decode",
    () =>
      Effect.gen(function* () {
        const ctx = yield* setup;
        yield* scrollUp(ctx.window, 900);
        yield* Effect.sleep("1 second");
        yield* quit(ctx.window);
        expect(yield* damageStoredPlaces(ctx.userData)).toBeGreaterThan(0);
        const window = yield* ctx.launch();
        yield* settled(panels(window), (shown) => shown.length === 2, "20 seconds");
        yield* rowsDrawn(window);
        yield* settled(belowView(window), (below) => below <= 1, "20 seconds");
        expect((yield* still(window)).scrollTop).toBe(0);
      }).pipe(Effect.scoped),
    400_000,
  );

  it.effect(
    "stays at the end through a reload while replies come, and at its place while replies come below it",
    () =>
      Effect.gen(function* () {
        const ctx = yield* setup;
        yield* Effect.sleep("500 millis");
        let next = turns;
        for (let round = 0; round < 6; round++) {
          yield* append(ctx, next, 1);
          next += 1;
          if (round === 2) yield* reload(ctx.window);
          yield* Effect.sleep("700 millis");
        }
        yield* promise(() =>
          scrollerOf(ctx.window)
            .getByText(`Answer ${turns + 5}`, { exact: true })
            .waitFor(),
        );
        yield* settled(belowView(ctx.window), (below) => below <= 1, "20 seconds");
        expect((yield* still(ctx.window)).scrollTop).toBe(0);

        const left = yield* scrollUp(ctx.window, 900);
        yield* Effect.sleep("600 millis");
        yield* reload(ctx.window);
        yield* shownAt(ctx.window, left);
        for (let round = 0; round < 3; round++) {
          yield* append(ctx, next, 1);
          next += 1;
          yield* promise(() =>
            scrollerOf(ctx.window)
              .getByText(`Answer ${next - 1}`, { exact: true })
              .waitFor(),
          );
          yield* Effect.sleep("500 millis");
          yield* shownAt(ctx.window, left);
        }
      }).pipe(Effect.scoped),
    400_000,
  );
});
