import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { tempDir } from "@usepico/kernel/testing";
import { Theme } from "@usepico/ui/client";
import { picoHome } from "@usepico/ui-page/testing";
import { BuiltApp } from "../test/electron.ts";
import {
  click,
  launch,
  openFromMenu,
  panel,
  panels,
  promise,
  settled,
  shownIn,
  tabIn,
  todoList,
} from "../test/layout-window.ts";
import { agentAt, Fixtures, startPico } from "../test/plugins.ts";

layer(Layer.mergeAll(BuiltApp.layer, Fixtures.layer), {
  excludeTestServices: true,
  timeout: "2 minutes",
})("the look of the desktop window", (it) => {
  it.effect(
    "draws Panels as cards with the radius of a control plus 4 px, 8 px apart and 8 px from the window, on the sidebar token, with a plain title for a lone tab",
    () =>
      Effect.gen(function* () {
        const { home, serverDir } = yield* picoHome;
        const { ui, todo } = yield* Fixtures;
        const server = yield* startPico(home, serverDir, [ui, todo]);
        const agent = yield* agentAt(server);
        yield* agent.add("buy milk");
        yield* agent.add("walk dog");
        const window = yield* launch(home, yield* tempDir);
        yield* promise(() => window.page.emulateMedia({ colorScheme: "dark" }));
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* openFromMenu(window, 0, "acme/todo/list");
        const list = todoList(yield* shownIn(window, 0));
        yield* click(list, "buy milk");
        yield* settled(panels(window), (shown) => shown.length === 2);
        const geometry = promise(() =>
          window.page.evaluate(() => {
            const [first, second] = [
              ...document.querySelectorAll(".pico-space-dock:not([hidden]) .dv-groupview"),
            ].map((group) => group.getBoundingClientRect());
            const card = document.querySelectorAll(".dv-groupview")[1];
            return {
              radius: card === undefined ? "" : getComputedStyle(card).borderTopLeftRadius,
              between: Math.round((second?.left ?? 0) - (first?.right ?? 0)),
              right: Math.round(innerWidth - (second?.right ?? 0)),
              bottom: Math.round(innerHeight - (second?.bottom ?? 0)),
              top: Math.round(second?.top ?? 0),
            };
          }),
        );
        expect(yield* geometry).toStrictEqual({
          radius: "12px",
          between: 8,
          right: 8,
          bottom: 8,
          top: 44,
        });
        const style = (selector: string, property: string) =>
          promise(() =>
            window.page
              .locator(selector)
              .first()
              .evaluate(
                (element, name) => getComputedStyle(element).getPropertyValue(name),
                property,
              ),
          );
        const dark = (token: string) => {
          const [r = 0, g = 0, b = 0] =
            (Theme.defaults[token]?.dark ?? "")
              .match(/[0-9a-f]{2}/gu)
              ?.map((hex) => Number.parseInt(hex, 16)) ?? [];
          return `rgb(${r}, ${g}, ${b})`;
        };
        expect(yield* style("body", "background-color")).toBe(dark("sidebar"));
        expect(
          yield* style(".pico-space-dock:not([hidden]) .dv-groupview", "background-color"),
        ).toBe(dark("background"));

        const lone = yield* promise(() =>
          tabIn(window, 1, "acme/todo/item").evaluate(
            (tab) => getComputedStyle(tab).backgroundColor,
          ),
        );
        expect(lone).toBe("rgba(0, 0, 0, 0)");
        yield* click(list, "walk dog");
        yield* settled(panels(window), (shown) => shown[1]?.length === 2);
        const active = yield* promise(() =>
          panel(window, 1)
            .locator(".dv-active-tab")
            .evaluate((tab) => getComputedStyle(tab).backgroundColor),
        );
        expect(active).not.toBe("rgba(0, 0, 0, 0)");
        yield* promise(() => tabIn(window, 1, "acme/todo/item").first().hover());
        yield* promise(() =>
          panel(window, 1).getByRole("button", { name: "Close acme/todo/item" }).last().click(),
        );
        yield* settled(panels(window), (shown) => shown[1]?.length === 1);
        expect(
          yield* promise(() =>
            panel(window, 1)
              .locator(".dv-tab")
              .evaluate((tab) => getComputedStyle(tab).backgroundColor),
          ),
        ).toBe("rgba(0, 0, 0, 0)");
      }).pipe(Effect.scoped),
    120_000,
  );

  it.effect(
    "marks its page for a title bar drawn over it on macOS alone, and drags the window by the strip's empty part there",
    () =>
      Effect.gen(function* () {
        const { home, serverDir } = yield* picoHome;
        const { ui, todo } = yield* Fixtures;
        yield* startPico(home, serverDir, [ui, todo]);
        const window = yield* launch(home, yield* tempDir);
        yield* settled(panels(window), (shown) => shown.length === 1);
        const region = (selector: string) =>
          promise(() =>
            window.page
              .locator(selector)
              .first()
              .evaluate((element) =>
                getComputedStyle(element).getPropertyValue("-webkit-app-region"),
              ),
          );
        const overlay = process.platform === "darwin";
        expect(
          yield* promise(() => window.page.locator("html").getAttribute("data-title-bar")),
        ).toBe(overlay ? "overlay" : null);
        expect([yield* region(".pico-bar"), yield* region(".pico-space-add")]).toStrictEqual(
          overlay ? ["drag", "no-drag"] : ["", ""],
        );
      }).pipe(Effect.scoped),
    120_000,
  );

  it.effect(
    "stops the transitions of the strip and the Panels under prefers-reduced-motion",
    () =>
      Effect.gen(function* () {
        const { home, serverDir } = yield* picoHome;
        const { ui, todo } = yield* Fixtures;
        yield* startPico(home, serverDir, [ui, todo]);
        const window = yield* launch(home, yield* tempDir);
        yield* settled(panels(window), (shown) => shown.length === 1);
        const duration = () =>
          promise(() =>
            window.page
              .getByRole("button", { name: "New Space", exact: true })
              .evaluate((button) => getComputedStyle(button).transitionDuration),
          );
        yield* promise(() => window.page.emulateMedia({ reducedMotion: "no-preference" }));
        expect(yield* duration()).toBe("0.16s, 0.16s, 0.16s");
        yield* promise(() => window.page.emulateMedia({ reducedMotion: "reduce" }));
        expect(yield* duration()).toBe("1e-05s");
      }).pipe(Effect.scoped),
    120_000,
  );
});
