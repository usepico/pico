// @effect-diagnostics globalTimers:off
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { BuiltApp } from "../test/electron.ts";
import { newSpace, openFromMenu, promise } from "../test/layout-window.ts";
import { panelWith } from "../test/panel-with.ts";
import { FirstParty } from "../test/pico.ts";
import {
  rowsDrawn,
  scrollUp,
  setup,
  spaceTitle,
  type Stand,
} from "../test/conversation-places-window.ts";

interface Sample {
  readonly scrollTop: number;
  readonly key: string | null;
  readonly text: string | null;
  readonly t: number;
  readonly visible: boolean;
}

// Records, in each animation frame of every page this window loads, the scrollTop of the conversation and
// the key of the row at the top of the view, while the conversation has a size. A frame is sampled before its
// layout, so a value is what the frame before it painted, and the first frame that shows the conversation is
// left out: its layout has not run the resize observers yet.
const recordStanding = ({ page }: Parameters<typeof rowsDrawn>[0]) =>
  promise(() =>
    page.addInitScript(() => {
      const samples: Array<Sample> = [];
      Object.assign(globalThis, { standing: samples });
      let before = false;
      const tick = () => {
        const scroller = document.querySelector<HTMLElement>(
          'section[aria-label^="Session "] [aria-label="Conversation"]',
        );
        const shown = scroller !== null && scroller.checkVisibility({ visibilityProperty: true });
        if (scroller !== null && shown && before) {
          const view = scroller.getBoundingClientRect().top;
          const row = [...scroller.querySelectorAll<HTMLElement>("[data-seqs]")]
            .filter((each) => each.parentElement?.closest("[data-seqs]") == null)
            .find((each) => each.getBoundingClientRect().bottom > view + 1);
          samples.push({
            scrollTop: scroller.scrollTop,
            key: row?.dataset["key"] ?? null,
            text: row?.textContent?.slice(0, 60) ?? null,
            t: performance.now(),
            visible: true,
          });
        }
        before = shown;
        requestAnimationFrame(tick);
      };
      tick();
    }),
  );

type Ctx = Effect.Success<typeof setup>;

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "8 minutes",
})("the frames of a conversation shown after a reload that found it hidden", (it) => {
  const scenario = (
    name: string,
    hide: (ctx: Ctx) => Effect.Effect<void, unknown, never>,
    show: (ctx: Ctx) => Effect.Effect<void, unknown, never>,
  ) =>
    it.effect(
      name,
      () =>
        Effect.gen(function* () {
          const ctx = yield* setup;
          const { window } = ctx;
          yield* recordStanding(window);
          const left: Stand = yield* scrollUp(window, 900);
          yield* Effect.sleep("600 millis");
          const before = yield* promise(() =>
            window.page.evaluate(() => {
              const scroller = document.querySelector<HTMLElement>(
                'section[aria-label^="Session "] [aria-label="Conversation"]',
              );
              const view = scroller?.getBoundingClientRect().top ?? 0;
              const row = [...(scroller?.querySelectorAll<HTMLElement>("[data-seqs]") ?? [])]
                .filter((each) => each.parentElement?.closest("[data-seqs]") == null)
                .find((each) => each.getBoundingClientRect().bottom > view + 1);
              return {
                key: row?.dataset["key"] ?? null,
                text: row?.textContent?.slice(0, 60) ?? null,
              };
            }),
          );
          expect(before?.key).toBe(left.key);
          expect(before?.text).toBeTruthy();
          yield* hide(ctx);
          yield* Effect.sleep("500 millis");
          for (let cycle = 0; cycle < 5; cycle++) {
            yield* promise(() => window.page.reload());
            yield* rowsDrawn(window);
            yield* promise(() =>
              window.page.evaluate(() => {
                (globalThis as unknown as { standing: Array<unknown> }).standing.length = 0;
              }),
            );
            yield* promise(() =>
              window.page.evaluate(() => {
                Object.assign(globalThis, { shownFrom: performance.now() });
              }),
            );
            yield* show(ctx);
            yield* Effect.sleep("1500 millis");
            const samples = yield* promise(() =>
              window.page.evaluate(() => {
                const { standing, shownFrom } = globalThis as unknown as {
                  standing: Array<Sample>;
                  shownFrom: number;
                };
                return standing.filter(({ t }) => t >= shownFrom);
              }),
            );
            expect(samples.length).toBeGreaterThan(20);
            expect(samples.filter(({ scrollTop }) => scrollTop > -50)).toStrictEqual([]);
            expect(samples.filter(({ key }) => key !== left.key)).toStrictEqual([]);
            expect(samples.filter(({ text }) => text !== before?.text)).toStrictEqual([]);
            expect(left.scrollTop).toBeLessThan(-500);
            yield* hide(ctx);
            yield* Effect.sleep("500 millis");
          }
        }).pipe(Effect.scoped),
      400_000,
    );

  scenario(
    "in a Space that another Space hid",
    (ctx) => newSpace(ctx.window),
    (ctx) => promise(() => spaceTitle(ctx.window, 1).click()),
  );

  const conversation = ({ page }: Ctx["window"]) =>
    page.getByRole("tab", { name: "Question 0 about the harbor", exact: true });
  scenario(
    "in a Panel whose other tab was in front",
    (ctx) =>
      Effect.gen(function* () {
        const tabs = yield* promise(() => ctx.window.page.getByRole("tab").allTextContents());
        if (!tabs.includes("Settings"))
          yield* openFromMenu(
            ctx.window,
            "Settings",
            undefined,
            panelWith(ctx.window, "Question 0 about the harbor"),
          );
        yield* promise(() =>
          ctx.window.page.getByRole("tab", { name: "Settings", exact: true }).click(),
        );
      }),
    (ctx) => promise(() => conversation(ctx.window).click()),
  );
});
