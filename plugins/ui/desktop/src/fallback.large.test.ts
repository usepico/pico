import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { tempDir } from "@usepico/kernel/testing";
import { picoHome } from "@usepico/ui-page/testing";
import { BuiltApp } from "../test/electron.ts";
import {
  click,
  launch,
  openFromMenu,
  panels,
  promise,
  settled,
  shownIn,
} from "../test/layout-window.ts";
import { Fixtures, startPico } from "../test/plugins.ts";

// A tab of acme/fallback-ui, whose Next button starts its next turn, and a way to read the texts of
// the fallbacks below it.
const fallbacksOf = (feature: string) =>
  Effect.gen(function* () {
    const { home, serverDir } = yield* picoHome;
    const { ui, fallbackUi } = yield* Fixtures;
    yield* startPico(home, serverDir, [ui, fallbackUi]);
    const window = yield* launch(home, yield* tempDir);
    yield* settled(panels(window), (shown) => shown.length === 1);
    yield* openFromMenu(window, 0, feature);
    const tab = yield* shownIn(window, 0);
    const texts = promise(() =>
      tab
        .getByTestId("acme/fallback-ui/fallbacks")
        .evaluate((list) => [...list.children].map((each) => each.textContent)),
    );
    return { tab, texts };
  });

layer(Layer.mergeAll(BuiltApp.layer, Fixtures.layer), {
  excludeTestServices: true,
  timeout: "2 minutes",
})("a Feature's fallback in the desktop window", (it) => {
  it.effect(
    "shows the element it returns, and keeps it up to date, when the implementation throws in its init or its view, and runs both click handlers of a button a part decorated",
    () =>
      Effect.gen(function* () {
        const { tab, texts } = yield* fallbacksOf("acme/fallback-ui/failing");
        const drawnIn = (turn: number) => [
          `no init: no init, turn ${turn}`,
          `no view: no view, turn ${turn}`,
          `clicked ${turn}, heard ${turn}`,
        ];
        yield* settled(texts, (shown) => shown.length === 3);
        expect(yield* texts).toStrictEqual(drawnIn(0));

        yield* click(tab, "Next");
        yield* click(tab, "clicked 0, heard 0");
        yield* settled(texts, (shown) => shown[2] !== drawnIn(0)[2]);
        expect(yield* texts).toStrictEqual(drawnIn(1));
      }).pipe(Effect.scoped),
    120_000,
  );

  it.effect(
    "shows, given a Failure that names the Feature on each render, when no plugin provides the Feature: rendered, as UiPlugin.original, bound as a child, inside another missing Feature's fallback, and below a Layer that has not built or failed to",
    () =>
      Effect.gen(function* () {
        const { tab, texts } = yield* fallbacksOf("acme/fallback-ui/missing");
        const outer = "nothing provides feature/acme/absent-ui/outer";
        const inner = "nothing provides feature/acme/absent-ui/inner";
        const drawnIn = (turn: number) => [
          `absent: ${outer}, turn ${turn}`,
          `original: ${outer}/original, turn ${turn}`,
          `bound: ${outer}, turn ${turn}`,
          `outer: ${outer}, inner: ${inner}, turn ${turn}shown ${turn}`,
          `waiting: Initial, inner: ${inner}, turn ${turn}bound: Initial, turn ${turn}`,
          `failed: no layer, inner: ${inner}, turn ${turn}bound: no layer, turn ${turn}`,
        ];
        yield* settled(texts, (shown) => shown.length === 6);
        expect(yield* texts).toStrictEqual(drawnIn(0));

        yield* click(tab, "Next");
        yield* settled(texts, (shown) => shown[0] !== drawnIn(0)[0]);
        expect(yield* texts).toStrictEqual(drawnIn(1));
      }).pipe(Effect.scoped),
    120_000,
  );
});
