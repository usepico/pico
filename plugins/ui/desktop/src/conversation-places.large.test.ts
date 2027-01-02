// @effect-diagnostics globalJsonInEffect:off globalTimers:off
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { BuiltApp, quit } from "../test/electron.ts";
import { panels, promise, settled } from "../test/layout-window.ts";
import { FirstParty } from "../test/pico.ts";
import { stepsRowWith, toolResultSeq } from "../test/steps-row.ts";
import {
  append,
  belowView,
  reload,
  rowsDrawn,
  restart,
  still,
  wheelBy,
  scrollerOf,
  scrollToSeq,
  s1,
  scrollUp,
  setup,
  shownAt,
  turns,
} from "../test/conversation-places-window.ts";

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "8 minutes",
})("a conversation in the desktop window", (it) => {
  it.effect(
    "comes back where its reader left it after a reload, 900 px up and in the middle",
    () =>
      Effect.gen(function* () {
        const { window, script } = yield* setup;
        const work = stepsRowWith(window, yield* toolResultSeq(script, s1, 0));
        yield* scrollToSeq(window, yield* toolResultSeq(script, s1, 0));
        const toggle = work.getByRole("button", { name: /^Worked for/u });
        yield* promise(() => toggle.click());
        yield* promise(() => work.getByRole("button", { name: "bash" }).waitFor());
        yield* promise(() => toggle.click());
        yield* promise(() =>
          work.getByRole("button", { name: "bash" }).waitFor({ state: "detached" }),
        );
        for (const place of [() => scrollUp(window, 900), () => scrollToSeq(window, turns * 2)]) {
          const left = yield* place();
          expect(left.scrollTop).toBeLessThan(-500);
          yield* Effect.sleep("600 millis");
          for (let round = 0; round < 5; round++) {
            yield* reload(window);
            yield* shownAt(window, left);
          }
        }
      }).pipe(Effect.scoped),
    400_000,
  );

  it.effect(
    "comes back where its reader left it after the app quit and started again on the same data",
    () =>
      Effect.gen(function* () {
        const ctx = yield* setup;
        let window = ctx.window;
        for (const place of [() => scrollUp(window, 900), () => scrollToSeq(window, turns * 2)]) {
          const left = yield* place();
          expect(left.scrollTop).toBeLessThan(-500);
          yield* Effect.sleep("600 millis");
          for (let round = 0; round < 3; round++) {
            window = yield* restart(ctx, window);
            yield* shownAt(window, left);
          }
        }
      }).pipe(Effect.scoped),
    400_000,
  );

  it.effect(
    "comes back at its end when it was left there, with the messages that came while the window was closed, and follows a message that comes then",
    () =>
      Effect.gen(function* () {
        const ctx = yield* setup;
        yield* reload(ctx.window);
        yield* settled(belowView(ctx.window), (below) => below <= 1, "20 seconds");
        const window = yield* restart(ctx, ctx.window);
        yield* settled(belowView(window), (below) => below <= 1, "20 seconds");
        yield* Effect.sleep("500 millis");
        yield* promise(() => window.app.close());
        yield* append(ctx, turns, 5);
        const later = yield* ctx.launch();
        yield* settled(panels(later), (shown) => shown.length === 2, "20 seconds");
        yield* promise(() =>
          scrollerOf(later)
            .getByText(`Answer ${turns + 4}`, { exact: true })
            .waitFor(),
        );
        yield* settled(belowView(later), (below) => below <= 1, "20 seconds");
        expect((yield* still(later)).scrollTop).toBe(0);
        yield* append(ctx, turns + 5, 1);
        yield* promise(() =>
          scrollerOf(later)
            .getByText(`Answer ${turns + 5}`, { exact: true })
            .waitFor(),
        );
        yield* settled(belowView(later), (below) => below <= 1, "20 seconds");
      }).pipe(Effect.scoped),
    400_000,
  );

  it.effect(
    "stays where it was left, 900 px up, when messages come while the window is closed",
    () =>
      Effect.gen(function* () {
        const ctx = yield* setup;
        const left = yield* scrollUp(ctx.window, 900);
        yield* Effect.sleep("600 millis");
        yield* quit(ctx.window);
        yield* append(ctx, turns, 5);
        const window = yield* ctx.launch();
        yield* settled(panels(window), (shown) => shown.length === 2, "20 seconds");
        yield* promise(() =>
          scrollerOf(window)
            .getByText(`Answer ${turns + 4}`, { exact: true })
            .waitFor(),
        );
        yield* shownAt(window, left);
        yield* append(ctx, turns + 5, 1);
        yield* promise(() =>
          scrollerOf(window)
            .getByText(`Answer ${turns + 5}`, { exact: true })
            .waitFor(),
        );
        yield* Effect.sleep("500 millis");
        yield* shownAt(window, left);
      }).pipe(Effect.scoped),
    400_000,
  );

  // The page unloads within 50 ms of the last wheel event, while the scroll is still on its way. The
  // test reads the place in the unload handler and after the reload.
  it.effect(
    "keeps the place the view stood at when the window reloads within 50 ms of a wheel",
    () =>
      Effect.gen(function* () {
        const { window } = yield* setup;
        let counted = 0;
        for (let round = 0; round < 12 && counted < 5; round++) {
          yield* promise(() =>
            window.page.evaluate(() => {
              sessionStorage.removeItem("unloaded");
              let lastWheel = 0;
              document.addEventListener(
                "wheel",
                () => (lastWheel = performance.timeOrigin + performance.now()),
                { capture: true },
              );
              addEventListener("beforeunload", () => {
                const scroller = document.querySelector<HTMLElement>('[aria-label="Conversation"]');
                if (scroller === null) return;
                const view = scroller.getBoundingClientRect().top;
                const rows = [...scroller.querySelectorAll<HTMLElement>("[data-seqs]")].filter(
                  (row) => row.parentElement?.closest("[data-seqs]") == null,
                );
                const row = rows.find((each) => each.getBoundingClientRect().bottom > view + 1);
                sessionStorage.setItem(
                  "unloaded",
                  JSON.stringify({
                    seq: Number(row?.dataset["seqs"]?.split(" ")[0]),
                    key: row?.dataset["key"] ?? "",
                    top: (row?.getBoundingClientRect().top ?? 0) - view,
                    scrollTop: scroller.scrollTop,
                    gap: performance.timeOrigin + performance.now() - lastWheel,
                  }),
                );
              });
            }),
          );
          yield* wheelBy(window, -500);
          yield* Effect.sleep("400 millis");
          yield* promise(() =>
            window.page.evaluate(() => {
              document.addEventListener("wheel", () => setTimeout(() => location.reload(), 20), {
                capture: true,
                once: true,
              });
            }),
          );
          yield* wheelBy(window, round % 2 === 0 ? -700 : 300);
          yield* Effect.sleep("500 millis");
          yield* promise(() => window.page.waitForLoadState("load"));
          yield* settled(panels(window), (shown) => shown.length === 2, "20 seconds");
          const recorded = yield* promise(() =>
            window.page.evaluate(() => sessionStorage.getItem("unloaded")),
          );
          const unloaded = JSON.parse(recorded ?? "null") as {
            seq: number;
            key: string;
            top: number;
            scrollTop: number;
            gap: number;
          } | null;
          if (unloaded === null || unloaded.gap > 50) continue;
          counted++;
          yield* rowsDrawn(window);
          yield* shownAt(window, unloaded);
        }
        expect(counted).toBe(5);
      }).pipe(Effect.scoped),
    400_000,
  );
});
