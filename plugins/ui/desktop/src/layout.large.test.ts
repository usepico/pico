import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { Locator } from "playwright";
import { tempDir } from "@usepico/kernel/testing";
import { Theme } from "@usepico/ui/client";
import { picoHome } from "@usepico/ui-page/testing";
import { BuiltApp, quit } from "../test/electron.ts";
import type { Hooks } from "../test/layout-page.ts";
import {
  launch,
  promise,
  settled,
  panel,
  tabIn,
  texts,
  spaces,
  panels,
  layoutOf,
  openFromMenu,
  shownIn,
  waitFor,
  statusOf,
  todoList,
  click,
  boxOf,
  drag,
  contentOf,
  layersOf,
  requestsSent,
  onlyPluginData,
} from "../test/layout-window.ts";
import { agentAt, Fixtures, startPico } from "../test/plugins.ts";

layer(Layer.mergeAll(BuiltApp.layer, Fixtures.layer), {
  excludeTestServices: true,
  timeout: "2 minutes",
})("the layout of the desktop window", (it) => {
  it.effect(
    "opens on one Space holding one empty Panel, lists in a Panel's + menu the Features a plugin offers that need no props and why a plugin offers none, and focuses a tab opened twice",
    () =>
      Effect.gen(function* () {
        const { home, serverDir } = yield* picoHome;
        const { ui, todo, badUi } = yield* Fixtures;
        yield* startPico(home, serverDir, [ui, todo, badUi]);
        const window = yield* launch(home, yield* tempDir);
        yield* settled(statusOf(window), (status) => status === "Connected");
        yield* settled(panels(window), (shown) => shown.length === 1);
        expect(yield* spaces(window)).toStrictEqual(["Space 1 *"]);
        expect(yield* panels(window)).toStrictEqual([[]]);
        expect(yield* promise(() => window.page.locator(".pico-tab").count())).toBe(0);

        yield* promise(() => panel(window, 0).getByRole("button", { name: "Open a tab" }).click());
        expect(yield* texts(window.page.getByRole("menuitem"))).toStrictEqual(["acme/todo/list"]);
        yield* waitFor(
          window.page.getByText(
            "the ui module of acme/bad-ui does not provide a default export made by UiPlugin.define",
          ),
        );
        yield* promise(() => window.page.getByRole("menuitem", { name: "acme/todo/list" }).click());
        yield* waitFor(todoList(yield* shownIn(window, 0)));
        expect(yield* panels(window)).toStrictEqual([["acme/todo/list *"]]);

        yield* openFromMenu(window, 0, "acme/todo/list");
        expect(yield* panels(window)).toStrictEqual([["acme/todo/list *"]]);
      }).pipe(Effect.scoped),
    120_000,
  );

  it.effect(
    "opens a todo clicked in the list beside it, focuses it when clicked again, replaces a tab in place, and opens one in a Space of its own, each Space with its own tabs",
    () =>
      Effect.gen(function* () {
        const { home, serverDir } = yield* picoHome;
        const { ui, todo } = yield* Fixtures;
        const server = yield* startPico(home, serverDir, [ui, todo]);
        const agent = yield* agentAt(server);
        yield* agent.add("buy milk");
        yield* agent.add("walk dog");
        const window = yield* launch(home, yield* tempDir);
        const sent = yield* requestsSent(window);
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* openFromMenu(window, 0, "acme/todo/list");
        const list = todoList(yield* shownIn(window, 0));

        yield* click(list, "buy milk");
        yield* settled(panels(window), (shown) => shown.length === 2);
        yield* waitFor((yield* shownIn(window, 1)).getByText("buy milk", { exact: true }));
        expect(yield* panels(window)).toStrictEqual([["acme/todo/list *"], ["acme/todo/item *"]]);

        yield* click(list, "walk dog");
        yield* settled(panels(window), (shown) => shown[1]?.length === 2);
        expect(yield* panels(window)).toStrictEqual([
          ["acme/todo/list *"],
          ["acme/todo/item", "acme/todo/item *"],
        ]);
        yield* click(list, "buy milk");
        yield* settled(panels(window), (shown) => shown[1]?.[0] === "acme/todo/item *");
        expect(yield* panels(window)).toStrictEqual([
          ["acme/todo/list *"],
          ["acme/todo/item *", "acme/todo/item"],
        ]);

        const milk = yield* shownIn(window, 1);
        yield* click(milk, "Edit here");
        yield* settled(panels(window), (shown) => shown[1]?.[0] === "acme/todo/edit *");
        yield* waitFor(milk.getByText("Editing buy milk"));
        expect(yield* panels(window)).toStrictEqual([
          ["acme/todo/list *"],
          ["acme/todo/edit *", "acme/todo/item"],
        ]);
        yield* click(milk, "Done");
        yield* settled(panels(window), (shown) => shown[1]?.[0] === "acme/todo/item *");

        yield* click(milk, "Open in a new Space");
        yield* settled(spaces(window), (shown) => shown.length === 2);
        expect(yield* spaces(window)).toStrictEqual(["Space 1", "Space 2 *"]);
        expect(yield* panels(window)).toStrictEqual([["acme/todo/item *"]]);
        yield* waitFor((yield* shownIn(window, 0)).getByText("buy milk", { exact: true }));

        yield* openFromMenu(window, 0, "acme/todo/list");
        yield* click(todoList(yield* shownIn(window, 0)), "walk dog");
        yield* settled(panels(window), (shown) => shown.length === 2);
        expect(yield* panels(window)).toStrictEqual([
          ["acme/todo/item", "acme/todo/list *"],
          ["acme/todo/item *"],
        ]);

        yield* click(window.page.locator(".pico-spaces"), "Space 1");
        expect(yield* spaces(window)).toStrictEqual(["Space 1 *", "Space 2"]);
        expect(yield* panels(window)).toStrictEqual([
          ["acme/todo/list *"],
          ["acme/todo/item *", "acme/todo/item"],
        ]);
        onlyPluginData(sent);
      }).pipe(Effect.scoped),
    120_000,
  );

  it.effect(
    "keeps a tab's content as it is when the tab is dragged into another Panel, to a Panel's edge, onto another Space or onto the new-Space button",
    () =>
      Effect.gen(function* () {
        const { home, serverDir } = yield* picoHome;
        const { ui, todo } = yield* Fixtures;
        const server = yield* startPico(home, serverDir, [ui, todo]);
        yield* (yield* agentAt(server)).add("buy milk");
        const window = yield* launch(home, yield* tempDir);
        const sent = yield* requestsSent(window);
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* openFromMenu(window, 0, "acme/todo/list");
        const list = yield* shownIn(window, 0);
        yield* click(todoList(list), "buy milk");
        yield* settled(panels(window), (shown) => shown.length === 2);
        const input = list.getByRole("textbox", { name: "New todo" });
        yield* promise(() => input.fill("half"));
        const draft = promise(() => input.inputValue());

        const right = yield* contentOf(window, 1);
        yield* drag(window, tabIn(window, 0, "acme/todo/list"), {
          x: right.x + right.width / 2,
          y: right.y + right.height / 2,
        });
        yield* settled(panels(window), (shown) => shown[1]?.length === 2);
        expect(yield* panels(window)).toStrictEqual([[], ["acme/todo/item", "acme/todo/list *"]]);
        expect(yield* draft).toBe("half");

        const below = yield* contentOf(window, 1);
        yield* drag(window, tabIn(window, 1, "acme/todo/list"), {
          x: below.x + below.width / 2,
          y: below.y + below.height - 10,
        });
        yield* settled(panels(window), (shown) => shown.length === 3);
        expect(yield* panels(window)).toStrictEqual([
          [],
          ["acme/todo/item *"],
          ["acme/todo/list *"],
        ]);
        expect(yield* draft).toBe("half");

        yield* promise(() =>
          window.page.getByRole("button", { name: "New Space", exact: true }).click(),
        );
        yield* click(window.page.locator(".pico-spaces"), "Space 1");
        const space2 = yield* boxOf(
          window.page.getByRole("button", { name: "Space 2", exact: true }),
        );
        yield* drag(window, tabIn(window, 2, "acme/todo/list"), {
          x: space2.x + space2.width / 2,
          y: space2.y + space2.height / 2,
        });
        yield* settled(spaces(window), (shown) => shown[1] === "Space 2 *");
        expect(yield* panels(window)).toStrictEqual([["acme/todo/list *"]]);
        expect(yield* draft).toBe("half");
        expect(yield* layoutOf(window)).toMatchObject([
          {
            title: "Space 1",
            panels: [{ tabs: [] }, { tabs: ["acme/todo/item *"] }, { tabs: [] }],
          },
          { title: "Space 2", panels: [{ tabs: ["acme/todo/list *"] }] },
        ]);

        const add = yield* boxOf(
          window.page.getByRole("button", { name: "New Space", exact: true }),
        );
        yield* drag(window, tabIn(window, 0, "acme/todo/list"), {
          x: add.x + add.width / 2,
          y: add.y + add.height / 2,
        });
        yield* settled(spaces(window), (shown) => shown.length === 3);
        expect(yield* spaces(window)).toStrictEqual(["Space 1", "Space 2", "Space 3 *"]);
        expect(yield* panels(window)).toStrictEqual([["acme/todo/list *"]]);
        expect(yield* draft).toBe("half");
        onlyPluginData(sent);
      }).pipe(Effect.scoped),
    120_000,
  );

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
            const [first, second] = [...document.querySelectorAll(".pico-space-dock:not([hidden]) .dv-groupview")]
              .map((group) => group.getBoundingClientRect());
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
        expect(yield* geometry).toStrictEqual({ radius: "12px", between: 8, right: 8, bottom: 8, top: 44 });
        const style = (selector: string, property: string) =>
          promise(() =>
            window.page
              .locator(selector)
              .first()
              .evaluate((element, name) => getComputedStyle(element).getPropertyValue(name), property),
          );
        const dark = (token: string) => {
          const [r = 0, g = 0, b = 0] = (Theme.defaults[token]?.dark ?? "").match(/[0-9a-f]{2}/gu)?.map((hex) => Number.parseInt(hex, 16)) ?? [];
          return `rgb(${r}, ${g}, ${b})`;
        };
        expect(yield* style("body", "background-color")).toBe(dark("sidebar"));
        expect(yield* style(".pico-space-dock:not([hidden]) .dv-groupview", "background-color")).toBe(dark("background"));

        const lone = (yield* promise(() => tabIn(window, 1, "acme/todo/item").evaluate((tab) => getComputedStyle(tab).backgroundColor)));
        expect(lone).toBe("rgba(0, 0, 0, 0)");
        yield* click(list, "walk dog");
        yield* settled(panels(window), (shown) => shown[1]?.length === 2);
        const active = yield* promise(() =>
          panel(window, 1).locator(".dv-active-tab").evaluate((tab) => getComputedStyle(tab).backgroundColor),
        );
        expect(active).not.toBe("rgba(0, 0, 0, 0)");
        yield* promise(() => tabIn(window, 1, "acme/todo/item").first().hover());
        yield* promise(() =>
          panel(window, 1).getByRole("button", { name: "Close acme/todo/item" }).last().click(),
        );
        yield* settled(panels(window), (shown) => shown[1]?.length === 1);
        expect(
          yield* promise(() =>
            panel(window, 1).locator(".dv-tab").evaluate((tab) => getComputedStyle(tab).backgroundColor),
          ),
        ).toBe("rgba(0, 0, 0, 0)");
      }).pipe(Effect.scoped),
    120_000,
  );

  it.effect("stops the transitions of the strip and the Panels under prefers-reduced-motion", () =>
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

  it.effect(
    "keeps the new-Space button and the current Space in view when more Spaces than fit, and scrolls the strip to switch, close and drop on the others",
    () =>
      Effect.gen(function* () {
        const { home, serverDir } = yield* picoHome;
        const { ui, todo } = yield* Fixtures;
        yield* startPico(home, serverDir, [ui, todo]);
        const window = yield* launch(home, yield* tempDir);
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* openFromMenu(window, 0, "acme/todo/list");
        const add = window.page.getByRole("button", { name: "New Space", exact: true });
        for (let n = 2; n <= 20; n += 1) yield* promise(() => add.click());
        expect((yield* spaces(window)).at(-1)).toBe("Space 20 *");
        const width = yield* promise(() => window.page.evaluate(() => innerWidth));
        const inView = (locator: Locator) =>
          Effect.map(boxOf(locator), ({ x, width: w }) => x >= 0 && x + w <= width);
        const chip = (title: string) =>
          window.page.locator(".pico-spaces").getByRole("button", { name: title, exact: true });
        expect(yield* inView(add)).toBe(true);
        expect(yield* inView(chip("Space 20"))).toBe(true);
        expect(yield* inView(chip("Space 1"))).toBe(false);

        const strip = yield* boxOf(window.page.locator(".pico-spaces"));
        const scroll = (x: number, y: number) =>
          promise(async () => {
            await window.page.mouse.move(strip.x + strip.width / 2, strip.y + strip.height / 2);
            await window.page.mouse.wheel(x, y);
          });
        yield* scroll(-5000, 0);
        yield* settled(inView(chip("Space 1")), (shown) => shown);
        yield* promise(() => chip("Space 1").click());
        expect((yield* spaces(window))[0]).toBe("Space 1 *");

        const target = yield* boxOf(chip("Space 2"));
        yield* drag(window, tabIn(window, 0, "acme/todo/list"), {
          x: target.x + target.width / 2,
          y: target.y + target.height / 2,
        });
        yield* settled(spaces(window), (shown) => shown[1] === "Space 2 *");
        expect(yield* panels(window)).toStrictEqual([["acme/todo/list *"]]);

        yield* scroll(0, 5000);
        const close = window.page.getByRole("button", { name: "Close Space 20" });
        yield* settled(inView(close), (shown) => shown);
        yield* promise(() => chip("Space 20").hover());
        yield* promise(() => close.click());
        yield* settled(spaces(window), (shown) => shown.length === 19);
        expect(yield* inView(add)).toBe(true);
      }).pipe(Effect.scoped),
    120_000,
  );

  it.effect(
    "resizes Panels by their divider, keeps a Panel whose last tab closes, closes a Panel and its tabs but never a Space's last, and closes a Space",
    () =>
      Effect.gen(function* () {
        const { home, serverDir } = yield* picoHome;
        const { ui, todo } = yield* Fixtures;
        const server = yield* startPico(home, serverDir, [ui, todo]);
        const agent = yield* agentAt(server);
        yield* agent.add("buy milk");
        // A tab whose content is gone no longer subscribes to the todos.
        const watching = (n: number) =>
          settled(
            agent.subscriptions,
            (open) => JSON.stringify(open) === JSON.stringify({ _tag: "Success", output: n }),
          );
        const window = yield* launch(home, yield* tempDir);
        const sent = yield* requestsSent(window);
        yield* settled(panels(window), (shown) => shown.length === 1);
        const close = window.page.getByRole("button", { name: "Close Panel" });
        expect(yield* promise(() => close.isVisible())).toBe(false);
        yield* openFromMenu(window, 0, "acme/todo/list");
        yield* click(todoList(yield* shownIn(window, 0)), "buy milk");
        yield* settled(panels(window), (shown) => shown.length === 2);

        const before = yield* boxOf(panel(window, 1));
        yield* promise(async () => {
          await window.page.mouse.move(before.x - 4, before.y + before.height / 2);
          await window.page.mouse.down();
          await window.page.mouse.move(before.x + 99, before.y + before.height / 2, {
            steps: 10,
          });
          await window.page.mouse.up();
        });
        const after = yield* boxOf(panel(window, 1));
        expect(Math.round(after.x - before.x)).toBeGreaterThan(80);

        yield* promise(() =>
          tabIn(window, 1, "acme/todo/item")
            .getByRole("button", { name: "Close acme/todo/item" })
            .click(),
        );
        yield* settled(panels(window), (shown) => shown[1]?.length === 0);
        expect(yield* panels(window)).toStrictEqual([["acme/todo/list *"], []]);

        expect(yield* promise(() => close.count())).toBe(2);
        yield* promise(() => panel(window, 0).locator(".dv-tabs-and-actions-container").hover());
        yield* promise(() => close.first().click());
        yield* settled(panels(window), (shown) => shown.length === 1);
        expect(yield* panels(window)).toStrictEqual([[]]);
        expect(yield* promise(() => window.page.locator(".pico-tab").count())).toBe(0);
        yield* watching(0);
        expect(yield* promise(() => close.isVisible())).toBe(false);

        yield* promise(() =>
          window.page.getByRole("button", { name: "New Space", exact: true }).click(),
        );
        yield* openFromMenu(window, 0, "acme/todo/list");
        yield* watching(1);
        yield* promise(() => window.page.getByRole("button", { name: "Space 2", exact: true }).hover());
        yield* promise(() => window.page.getByRole("button", { name: "Close Space 2" }).click());
        expect(yield* spaces(window)).toStrictEqual(["Space 1 *"]);
        expect(yield* promise(() => window.page.locator(".pico-tab").count())).toBe(0);
        yield* watching(0);
        onlyPluginData(sent);
      }).pipe(Effect.scoped),
    120_000,
  );

  it.effect(
    "shows after a quit and relaunch the same Spaces, Panels, sizes, tabs and current Space, and sends pico/server no layout",
    () =>
      Effect.gen(function* () {
        const userData = yield* tempDir;
        const { home, serverDir } = yield* picoHome;
        const { ui, todo } = yield* Fixtures;
        const server = yield* startPico(home, serverDir, [ui, todo]);
        const agent = yield* agentAt(server);
        yield* agent.add("buy milk");
        yield* agent.add("walk dog");
        const before = yield* Effect.scoped(
          Effect.gen(function* () {
            const window = yield* launch(home, userData);
            const sent = yield* requestsSent(window);
            yield* settled(panels(window), (shown) => shown.length === 1);
            yield* openFromMenu(window, 0, "acme/todo/list");
            const list = todoList(yield* shownIn(window, 0));
            yield* click(list, "buy milk");
            yield* click(list, "walk dog");
            yield* settled(panels(window), (shown) => shown[1]?.length === 2);
            yield* promise(() => tabIn(window, 1, "acme/todo/item").first().click());
            const divider = yield* boxOf(panel(window, 1));
            yield* promise(async () => {
              await window.page.mouse.move(divider.x - 1, divider.y + divider.height / 2);
              await window.page.mouse.down();
              await window.page.mouse.move(divider.x + 150, divider.y + divider.height / 2, {
                steps: 10,
              });
              await window.page.mouse.up();
            });
            yield* promise(() =>
              window.page.getByRole("button", { name: "New Space", exact: true }).click(),
            );
            yield* openFromMenu(window, 0, "acme/todo/list");
            yield* click(window.page.locator(".pico-spaces"), "Space 1");
            yield* settled(panels(window), (shown) => shown[1]?.[0] === "acme/todo/item *");
            const shown = yield* layoutOf(window);
            onlyPluginData(sent);
            yield* quit(window);
            return shown;
          }),
        );
        expect(before).toStrictEqual([
          {
            title: "Space 1",
            shown: true,
            panels: [
              expect.objectContaining({ tabs: ["acme/todo/list *"] }),
              expect.objectContaining({ tabs: ["acme/todo/item *", "acme/todo/item"] }),
            ],
          },
          {
            title: "Space 2",
            shown: false,
            panels: [expect.objectContaining({ tabs: ["acme/todo/list *"] })],
          },
        ]);

        const window = yield* launch(home, userData);
        yield* settled(layoutOf(window), (shown) => shown.length === 2);
        // A width comes back to within a pixel: the 8 px gaps leave halves that round either way.
        const rounded = (shown: typeof before) =>
          shown.map((space) => ({
            ...space,
            panels: space.panels.map((each) => ({ ...each, width: undefined })),
          }));
        const after = yield* layoutOf(window);
        expect(rounded(after)).toStrictEqual(rounded(before));
        const widths = (shown: typeof before) =>
          shown.flatMap((space) => space.panels.map((each) => Number.parseFloat(String(each.width))));
        widths(after).forEach((width, at) =>
          expect(Math.abs(width - (widths(before)[at] ?? 0))).toBeLessThanOrEqual(1),
        );
        yield* waitFor((yield* shownIn(window, 1)).getByText("buy milk", { exact: true }));
      }).pipe(Effect.scoped),
    120_000,
  );

  it.effect(
    "keeps a layout change made just before each quit",
    () =>
      Effect.gen(function* () {
        const userData = yield* tempDir;
        const { home, serverDir } = yield* picoHome;
        const { ui, todo } = yield* Fixtures;
        yield* startPico(home, serverDir, [ui, todo]);
        for (const shown of [1, 2, 3])
          yield* Effect.scoped(
            Effect.gen(function* () {
              const window = yield* launch(home, userData);
              yield* settled(spaces(window), (titles) => titles.length === shown);
              yield* promise(() =>
                window.page.getByRole("button", { name: "New Space", exact: true }).click(),
              );
              yield* quit(window);
            }),
          );
        const window = yield* launch(home, userData);
        yield* settled(panels(window), (shown) => shown.length === 1);
        expect(yield* spaces(window)).toStrictEqual(["Space 1", "Space 2", "Space 3", "Space 4 *"]);
      }).pipe(Effect.scoped),
    120_000,
  );

  it.effect(
    "keeps a tab whose plugin is gone, saying no plugin provides it, shows its content again once the plugin is back, and shows a tab whose stored props its Feature rejects as that error alone",
    () =>
      Effect.gen(function* () {
        const userData = yield* tempDir;
        const { home, serverDir } = yield* picoHome;
        const { ui, todo } = yield* Fixtures;
        yield* Effect.scoped(
          Effect.gen(function* () {
            const server = yield* startPico(home, serverDir, [ui, todo]);
            yield* (yield* agentAt(server)).add("buy milk");
            const window = yield* launch(home, userData);
            yield* settled(panels(window), (shown) => shown.length === 1);
            yield* openFromMenu(window, 0, "acme/todo/list");
            yield* click(todoList(yield* shownIn(window, 0)), "buy milk");
            yield* settled(panels(window), (shown) => shown.length === 2);
            yield* quit(window);
          }),
        );

        const without = yield* startPico(home, serverDir, [ui]);
        const window = yield* launch(home, userData);
        yield* waitFor((yield* shownIn(window, 0)).getByText("no plugin provides acme/todo/list"));
        yield* waitFor((yield* shownIn(window, 1)).getByText("no plugin provides acme/todo/item"));
        expect(yield* panels(window)).toStrictEqual([["acme/todo/list *"], ["acme/todo/item *"]]);

        yield* without.stop;
        yield* (yield* agentAt(yield* startPico(home, serverDir, [ui, todo]))).add("buy milk");
        yield* waitFor(todoList(yield* shownIn(window, 0)));
        yield* waitFor((yield* shownIn(window, 1)).getByText("buy milk", { exact: true }));

        yield* promise(() =>
          window.page.evaluate(
            (layout) => (globalThis as unknown as { hooks: Hooks }).hooks.setStoredLayout(layout),
            JSON.stringify({
              current: "space-1",
              spaces: [
                {
                  id: "space-1",
                  title: "Space 1",
                  dock: {
                    grid: {
                      root: {
                        type: "branch",
                        data: [
                          {
                            type: "leaf",
                            data: { views: ["tab-1"], activeView: "tab-1", id: "1" },
                            size: 50,
                          },
                          {
                            type: "leaf",
                            data: { views: ["tab-2"], activeView: "tab-2", id: "2" },
                            size: 50,
                          },
                        ],
                        size: 100,
                      },
                      width: 100,
                      height: 100,
                      orientation: "HORIZONTAL",
                    },
                    panels: {
                      "tab-1": {
                        id: "tab-1",
                        contentComponent: "tab",
                        title: "acme/todo/list",
                        params: { feature: "acme/todo/list", props: {} },
                      },
                      "tab-2": {
                        id: "tab-2",
                        contentComponent: "tab",
                        title: "acme/todo/item",
                        params: { feature: "acme/todo/item", props: { sesion: 1 } },
                      },
                    },
                    activeGroup: "1",
                  },
                  recent: ["1", "2"],
                },
              ],
            }),
          ),
        );
        yield* quit(window);
        const again = yield* launch(home, userData);
        yield* waitFor(
          (yield* shownIn(again, 1)).getByText(
            'invalid props for acme/todo/item: Missing key at ["id"]',
          ),
        );
        yield* waitFor(todoList(yield* shownIn(again, 0)));
      }).pipe(Effect.scoped),
    120_000,
  );

  it.effect(
    "shows the daemon's todos in a tab, an add from the window and one from an agent within 2 s, and todo lists in two Spaces from one plugin layer and one subscription, whose layer closes only after its tabs show it no more",
    () =>
      Effect.gen(function* () {
        const { home, serverDir } = yield* picoHome;
        const { ui, todo } = yield* Fixtures;
        const server = yield* startPico(home, serverDir, [ui, todo]);
        const agent = yield* agentAt(server);
        const window = yield* launch(home, yield* tempDir);
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* openFromMenu(window, 0, "acme/todo/list");
        const first = yield* shownIn(window, 0);
        yield* promise(async () => {
          await first.getByRole("textbox", { name: "New todo" }).fill("buy milk");
          await first.getByRole("button", { name: "Add" }).click();
        });
        yield* promise(() => first.getByText("buy milk").waitFor({ timeout: 2_000 }));
        yield* agent.add("from agent");
        yield* promise(() => first.getByText("from agent").waitFor({ timeout: 2_000 }));

        yield* promise(() =>
          window.page.getByRole("button", { name: "New Space", exact: true }).click(),
        );
        yield* openFromMenu(window, 0, "acme/todo/list");
        const second = yield* shownIn(window, 0);
        yield* waitFor(second.getByText("from agent"));
        expect(yield* texts(second.getByRole("listitem"))).toStrictEqual([
          "buy milk",
          "from agent",
        ]);
        expect(yield* agent.subscriptions).toStrictEqual({ _tag: "Success", output: 1 });
        expect(yield* layersOf(window)).toStrictEqual({ builds: 1, todoListsAtClose: [] });

        yield* server.stop;
        yield* settled(statusOf(window), (status) => status === "Disconnected");
        yield* startPico(home, serverDir, [ui]);
        yield* waitFor(second.getByText("no plugin provides acme/todo/list"));
        yield* promise(() =>
          window.page.waitForFunction(
            () =>
              (globalThis as unknown as { hooks: Hooks }).hooks.layers.todoListsAtClose.length ===
              1,
          ),
        );
        expect(yield* layersOf(window)).toStrictEqual({ builds: 1, todoListsAtClose: [0] });
      }).pipe(Effect.scoped),
    120_000,
  );

  it.effect(
    "opened while pico/server is down, shows the tabs and todos it showed last, and the daemon's todos once it is back",
    () =>
      Effect.gen(function* () {
        const userData = yield* tempDir;
        const { home, serverDir } = yield* picoHome;
        const { ui, todo } = yield* Fixtures;
        yield* Effect.scoped(
          Effect.gen(function* () {
            const server = yield* startPico(home, serverDir, [ui, todo]);
            const agent = yield* agentAt(server);
            yield* agent.add("buy milk");
            yield* agent.add("from agent");
            const first = yield* launch(home, userData);
            yield* settled(panels(first), (shown) => shown.length === 1);
            yield* openFromMenu(first, 0, "acme/todo/list");
            yield* waitFor((yield* shownIn(first, 0)).getByText("from agent"));
            // QueryPersistence writes a changed answer to the device database within a second.
            yield* Effect.sleep("1500 millis");
            yield* quit(first);
          }),
        );

        const window = yield* launch(home, userData);
        yield* settled(statusOf(window), (status) => status === "Disconnected");
        const list = yield* shownIn(window, 0);
        yield* waitFor(list.getByText("from agent"));
        expect(yield* texts(list.getByRole("listitem"))).toStrictEqual(["buy milk", "from agent"]);

        const server = yield* startPico(home, serverDir, [ui, todo]);
        yield* (yield* agentAt(server)).add("after the restart");
        yield* promise(() => list.getByText("after the restart").waitFor({ timeout: 5_000 }));
        expect(yield* texts(list.getByRole("listitem"))).toStrictEqual(["after the restart"]);
      }).pipe(Effect.scoped),
    120_000,
  );
});
