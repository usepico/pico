// @effect-diagnostics nodeBuiltinImport:off
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { BuiltApp, shownOnLinux } from "../test/electron.ts";
import { closeTab, promise } from "../test/layout-window.ts";
import {
  bodyOf,
  demoWindow,
  opener,
  picturesHome,
  startSampling,
  stopSampling,
} from "../test/markdown-pictures.ts";
import { FirstParty, startDaemon } from "../test/pico.ts";
import type { Window } from "../test/electron.ts";

// What a person sees while a picture's tab is hidden, closed or scrolled away from, and shown again: frames in which
// a picture is drawn from an object URL that no longer exists, and how long the first picture stays undrawn.
const shownAgain = (
  window: Window,
  name: string,
  alt: string,
  prepare: Effect.Effect<void>,
  show: Effect.Effect<void>,
) =>
  Effect.gen(function* () {
    yield* prepare;
    yield* startSampling(window, name);
    const started = yield* promise(() => window.page.evaluate(() => performance.now()));
    yield* show;
    yield* promise(() =>
      window.page.waitForFunction(
        (wanted) =>
          [...document.querySelectorAll<HTMLImageElement>(`img[alt="${wanted}"]`)].some(
            (img) => img.complete && img.naturalWidth > 0,
          ),
        alt,
        { timeout: 30_000 },
      ),
    );
    yield* Effect.sleep("1500 millis");
    const frames = (yield* stopSampling(window)).filter(({ t }) => t >= started);
    const first = frames.find(({ pictures }) =>
      pictures.some((each) => each.alt === alt && each.drawn),
    );
    return {
      broken: frames.filter(({ pictures }) => pictures.some(({ broken }) => broken)).length,
      blankMs: first === undefined ? Infinity : Math.round(first.t - started),
    };
  });

const guideTab = (window: Window) => window.page.locator('.dv-tab[aria-label="guide.md"]');

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "15 minutes",
})("a picture when its tab is shown again", (it) => {
  it.effect(
    "never draw an object URL that is gone, online and with pico stopped",
    () =>
      Effect.gen(function* () {
        const { home } = yield* picturesHome();
        const daemon = yield* startDaemon(home);
        const window = yield* demoWindow(home);
        yield* shownOnLinux(window);
        yield* opener(window, "guide.md");
        const guide = bodyOf(window, "guide.md");
        yield* promise(() => guide.locator('img[alt="Dock"]').waitFor({ timeout: 30_000 }));
        yield* Effect.sleep("3 seconds");

        const results: Record<string, { broken: number; blankMs: number }> = {};
        const round = (mode: string) =>
          Effect.gen(function* () {
            results[`${mode} hide 10 s`] = yield* shownAgain(
              window,
              "guide.md",
              "Dock",
              Effect.andThen(opener(window, "a.md"), Effect.sleep("10 seconds")),
              promise(() => guideTab(window).click()),
            );
            for (const delay of ["0 seconds", "1 second", "10 seconds"] as const) {
              results[`${mode} close, open after ${delay}`] = yield* shownAgain(
                window,
                "guide.md",
                "Dock",
                Effect.andThen(closeTab(window, bodyOf(window, "guide.md")), Effect.sleep(delay)),
                opener(window, "guide.md"),
              );
            }
            yield* opener(window, "tall.md");
            const tall = bodyOf(window, "tall.md");
            yield* promise(() => tall.locator('img[alt="p4"]').waitFor({ timeout: 30_000 }));
            const scrollTo = (top: "end" | "start") =>
              promise(() =>
                tall.evaluate((each, where) => {
                  each.scrollTop = where === "end" ? each.scrollHeight : 0;
                }, top),
              );
            results[`${mode} scroll away 10 s and back`] = yield* shownAgain(
              window,
              "tall.md",
              "p4",
              Effect.andThen(scrollTo("end"), Effect.sleep("10 seconds")),
              scrollTo("start"),
            );
            yield* closeTab(window, tall);
            yield* opener(window, "guide.md");
          });
        yield* round("online");
        yield* daemon.stop;
        yield* round("stopped");
        for (const [label, { broken, blankMs }] of Object.entries(results)) {
          expect(broken, label).toBe(0);
          expect(blankMs, label).toBeLessThan(5_000);
        }
      }).pipe(Effect.scoped),
    840_000,
  );
});
