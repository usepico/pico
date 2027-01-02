import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { standing, typeInBox, pickRow } from "../test/history-home.ts";
import { mod, press } from "../test/keys-home.ts";
import { boxOf, rowsOf } from "../test/palette-home.ts";
import { BuiltApp } from "../test/electron.ts";
import { moveToNewSpace, panels, promise, sessionRow, settled } from "../test/layout-window.ts";
import { FirstParty } from "../test/pico.ts";
import {
  belowView,
  reload,
  still,
  wheelBy,
  s1,
  s2,
  scrollerOf,
  scrollUp,
  secondSession,
  setup,
  shownAt,
} from "../test/conversation-places-window.ts";

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "8 minutes",
})("a conversation tab in the desktop window", (it) => {
  it.effect(
    "comes back to each conversation's place when the tab shows another and then the first again",
    () =>
      Effect.gen(function* () {
        const ctx = yield* setup;
        const { window } = ctx;
        yield* secondSession(ctx);
        const show = (session: string, text: string) =>
          Effect.gen(function* () {
            yield* promise(() => sessionRow(window, session).click());
            yield* promise(() => scrollerOf(window).getByText(text).first().waitFor());
          });
        const a = yield* scrollUp(window, 900);
        yield* Effect.sleep("600 millis");
        yield* show(s2, "Tide 0");
        yield* settled(belowView(window), (below) => below <= 1, "20 seconds");
        const b = yield* scrollUp(window, 300);
        yield* Effect.sleep("600 millis");
        for (const [session, text, wanted] of [
          [s1, "Question 0", a],
          [s2, "Tide 0", b],
          [s1, "Question 0", a],
        ] as const) {
          yield* show(session, text);
          yield* shownAt(window, wanted);
        }
      }).pipe(Effect.scoped),
    400_000,
  );

  it.effect(
    "keeps its place when the tab moves to a new Space",
    () =>
      Effect.gen(function* () {
        const { window } = yield* setup;
        const left = yield* scrollUp(window, 900);
        yield* Effect.sleep("600 millis");
        yield* moveToNewSpace(window, "Question 0 about the harbor");
        yield* promise(() => scrollerOf(window).locator("[data-seqs]").first().waitFor());
        yield* shownAt(window, left);
      }).pipe(Effect.scoped),
    400_000,
  );

  it.effect(
    "opens at its end when it is opened again after it was closed, and at its place with Reopen closed tab",
    () =>
      Effect.gen(function* () {
        const { window } = yield* setup;
        yield* scrollUp(window, 900);
        yield* Effect.sleep("600 millis");
        const title = window.page.getByRole("tab", { name: "Question 0 about the harbor" });
        yield* promise(() => title.click({ button: "middle" }));
        yield* promise(() => sessionRow(window, s1).click());
        yield* promise(() => scrollerOf(window).locator("[data-seqs]").first().waitFor());
        yield* settled(belowView(window), (below) => below <= 1, "20 seconds");
        const second = yield* scrollUp(window, 1200);
        yield* Effect.sleep("600 millis");
        yield* promise(() => title.click({ button: "middle" }));
        yield* promise(async () => {
          await window.page.getByRole("tab", { name: "Sessions", exact: true }).click({
            button: "right",
          });
          await window.page.locator(".pico-menu").getByText("Reopen closed tab").click();
        });
        yield* promise(() => scrollerOf(window).locator("[data-seqs]").first().waitFor());
        yield* shownAt(window, second);
        expect((yield* panels(window)).length).toBe(2);
      }).pipe(Effect.scoped),
    400_000,
  );

  it.effect(
    "shows a search hit over the kept place, keeps the hit's place for a reload, and keeps the place the reader scrolled to after it",
    () =>
      Effect.gen(function* () {
        const { window } = yield* setup;
        yield* scrollUp(window, 900);
        yield* Effect.sleep("600 millis");
        const words = "ship 40 at the north pier";
        yield* press(window, mod("k"));
        yield* promise(() => boxOf(window).waitFor());
        yield* typeInBox(window, words);
        yield* settled(
          rowsOf(window),
          (shown) => shown.at(-1)?.group === "Messages" && (shown.at(-1)?.rows.length ?? 0) >= 1,
          "20 seconds",
        );
        yield* pickRow(window, words);
        const hit = yield* settled(
          standing(window, s1, words),
          (now) => now !== null && now.visible && Math.abs(now.off) < 5,
          "20 seconds",
        );
        yield* Effect.sleep("1 second");
        const offBefore = hit?.off ?? 0;
        yield* reload(window);
        const after = yield* settled(
          Effect.andThen(Effect.sleep("300 millis"), standing(window, s1, words)),
          (now) => now !== null && Math.abs(now.off - offBefore) <= 2,
          "20 seconds",
        );
        expect(after?.visible).toBe(true);

        yield* wheelBy(window, -1000);
        const scrolled = yield* still(window);
        yield* Effect.sleep("600 millis");
        yield* reload(window);
        yield* shownAt(window, scrolled);
      }).pipe(Effect.scoped),
    400_000,
  );
});
