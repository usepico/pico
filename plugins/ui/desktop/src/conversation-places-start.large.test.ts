import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { BuiltApp } from "../test/electron.ts";
import { promise, resizedTo, settled } from "../test/layout-window.ts";
import { FirstParty } from "../test/pico.ts";
import {
  belowView,
  restart,
  scrollerOf,
  scrollUp,
  setup,
  shownAt,
  still,
} from "../test/conversation-places-window.ts";

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "8 minutes",
})("a conversation that opens with a kept place", (it) => {
  it.effect(
    "lets a reader who scrolls before the rows have come win, and never jumps to the kept place afterwards",
    () =>
      Effect.gen(function* () {
        const { window } = yield* setup;
        yield* scrollUp(window, 900);
        yield* Effect.sleep("600 millis");
        // A wheel turn that reaches the scroller once it is mounted and before it has any row.
        yield* promise(() =>
          window.page.addInitScript(() => {
            const watch = new MutationObserver(() => {
              const scroller = document.querySelector('[aria-label="Conversation"]');
              if (scroller === null) return;
              watch.disconnect();
              let turns = 0;
              const turn = setInterval(() => {
                if (scroller.querySelector("[data-seqs]") !== null) {
                  clearInterval(turn);
                  sessionStorage.setItem("wheels-before-rows", String(turns));
                  return;
                }
                turns++;
                scroller.dispatchEvent(new WheelEvent("wheel", { deltaY: 20 }));
              }, 2);
            });
            watch.observe(document, { childList: true, subtree: true });
          }),
        );
        yield* promise(() => window.page.reload());
        yield* promise(() => scrollerOf(window).locator("[data-seqs]").first().waitFor());
        yield* Effect.sleep("3 seconds");
        expect(
          yield* promise(() =>
            window.page.evaluate(() => sessionStorage.getItem("wheels-before-rows")),
          ),
        ).not.toBe("0");
        expect((yield* still(window)).scrollTop).toBe(0);
        yield* settled(belowView(window), (below) => below <= 1);
      }).pipe(Effect.scoped),
    400_000,
  );

  it.effect(
    "puts the same message at the top of the view when the window is 200 px narrower at the start",
    () =>
      Effect.gen(function* () {
        const ctx = yield* setup;
        const left = yield* scrollUp(ctx.window, 900);
        yield* Effect.sleep("600 millis");
        const width = yield* promise(() => ctx.window.page.evaluate(() => innerWidth));
        const height = yield* promise(() => ctx.window.page.evaluate(() => innerHeight));
        const window = yield* restart(ctx, ctx.window);
        yield* resizedTo(window, width - 200, height);
        yield* shownAt(window, left);
      }).pipe(Effect.scoped),
    400_000,
  );
});
