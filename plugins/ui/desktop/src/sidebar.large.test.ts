import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { tempDir } from "@usepico/kernel/testing";
import { picoHome } from "@usepico/ui-page/testing";
import { BuiltApp, quit, type Window } from "../test/electron.ts";
import {
  boxOf,
  click,
  contentOf,
  drag,
  launch,
  layoutOf,
  newSpace,
  openFromMenu,
  onlyPanel,
  panels,
  pickSidebar,
  promise,
  resize,
  settled,
  sidebar,
  sidebarMenu,
  sidebarToggle,
  spaces,
  tabIn,
  todoList,
} from "../test/layout-window.ts";
import { panelWith } from "../test/panel-with.ts";
import { agentAt, Fixtures, startPico } from "../test/plugins.ts";

const list = "acme/todo/list";
const swatch = "acme/swatch-a-ui/swatch";

const shown = (window: Window) => promise(() => sidebar(window).isVisible());

// A sidebar 0 px wide is not visible to Playwright, but Tab and a screen reader still reach it.
const gone = (window: Window) =>
  settled(
    promise(() => sidebar(window).count()),
    (n) => n === 0,
  );

// The width of the sidebar and of the first Panel, and where that Panel starts.
const widths = (window: Window) =>
  Effect.gen(function* () {
    const [side, first] = [yield* boxOf(sidebar(window)), yield* boxOf(onlyPanel(window))];
    return {
      sidebar: Math.round(side.width),
      at: Math.round(first.x),
      panel: Math.round(first.width),
    };
  });

// dockview places the sidebar's content a frame after the Panels.
const widthsAre = (window: Window, sidebar: number, panel: number) =>
  settled(
    widths(window),
    (now) => now.sidebar === sidebar && now.at === sidebar + 8 && now.panel === panel,
  );

// dockview hears of a new size in one frame and lays out for it in the next.
const laidOut = ({ page }: Window) =>
  promise(() =>
    page.evaluate(async () => {
      for (const _ of [1, 2]) await new Promise(requestAnimationFrame);
    }),
  );

const dragEdge = (window: Window, to: number) =>
  Effect.flatMap(boxOf(sidebar(window)), ({ x, y, width, height }) =>
    promise(async () => {
      const { mouse } = window.page;
      await mouse.move(x + width + 4, y + height / 2);
      await mouse.down();
      await mouse.move(to + 4, y + height / 2, { steps: 10 });
      await mouse.up();
    }),
  );

const shortcut = ({ page }: Window) => promise(() => page.keyboard.press("ControlOrMeta+b"));

const onToggle = (window: Window) =>
  promise(() => sidebarToggle(window).evaluate((button) => button === document.activeElement));

layer(Layer.mergeAll(BuiltApp.layer, Fixtures.layer), {
  excludeTestServices: true,
  timeout: "2 minutes",
})("the sidebar of a Space in the desktop window", (it) => {
  it.effect(
    "is 264 px wide beside the Panels whatever the window's width, drags between 220 and 420 px, gives its room to the Panels while hidden, and comes back after a quit as it was left, shown or hidden",
    () =>
      Effect.gen(function* () {
        const userData = yield* tempDir;
        const { home, serverDir } = yield* picoHome;
        const { ui, keysUi, todo, swatchUi } = yield* Fixtures;
        yield* startPico(home, serverDir, [ui, keysUi, todo, swatchUi]);
        const relaunched = Effect.fn(function* (window: Window) {
          yield* quit(window);
          const again = yield* launch(home, userData);
          yield* resize(again, 1000, 700);
          yield* settled(panels(again), (all) => all.length === 1);
          yield* promise(() => sidebarToggle(again).waitFor());
          return again;
        });
        const first = yield* launch(home, userData);
        yield* resize(first, 1000, 700);
        yield* pickSidebar(first, list);
        yield* promise(() => todoList(sidebar(first)).waitFor());
        yield* widthsAre(first, 264, 720);
        yield* resize(first, 1280, 700);
        yield* widthsAre(first, 264, 1000);
        yield* resize(first, 1000, 700);
        yield* widthsAre(first, 264, 720);
        for (const [to, width] of [
          [100, 220],
          [700, 420],
          [310, 310],
        ] as const) {
          yield* dragEdge(first, to);
          yield* widthsAre(first, width, 984 - width);
        }

        const second = yield* relaunched(first);
        yield* widthsAre(second, 310, 674);
        yield* promise(() => sidebar(second).getByRole("textbox", { name: "New todo" }).focus());
        yield* shortcut(second);
        yield* gone(second);
        yield* settled(boxOf(onlyPanel(second)), ({ x, width }) => x === 8 && width === 984);
        expect(yield* onToggle(second)).toBe(true);

        const third = yield* relaunched(second);
        yield* settled(boxOf(onlyPanel(third)), ({ x, width }) => x === 8 && width === 984);
        yield* gone(third);
        yield* promise(() => sidebarToggle(third).click());
        yield* widthsAre(third, 310, 674);
        yield* promise(() => todoList(sidebar(third)).waitFor());
      }).pipe(Effect.scoped),
    120_000,
  );

  it.effect(
    "keeps its width, and the Panels their tabs and sizes, when another sidebar takes its place, leaves while no plugin offers one, and comes back at its width once one does",
    () =>
      Effect.gen(function* () {
        const { home, serverDir } = yield* picoHome;
        const { ui, keysUi, todo, swatchUi } = yield* Fixtures;
        const server = yield* startPico(home, serverDir, [ui, keysUi, todo, swatchUi]);
        yield* (yield* agentAt(server)).add("buy milk");
        const window = yield* launch(home, yield* tempDir);
        yield* resize(window, 1000, 700);
        yield* pickSidebar(window, list);
        yield* widthsAre(window, 264, 720);
        yield* dragEdge(window, 310);
        yield* click(sidebar(window), "buy milk");
        yield* settled(panels(window), (all) => all[0]?.length === 1);
        yield* widthsAre(window, 310, 674);
        const before = yield* layoutOf(window);
        yield* sidebarMenu(window, swatch);
        yield* promise(() => sidebar(window).getByLabel("Swatch A").waitFor());
        expect(yield* layoutOf(window)).toStrictEqual(before);
        expect((yield* widths(window)).sidebar).toBe(310);

        const name = sidebar(window).getByRole("button", { name: swatch });
        const menu = window.page.getByRole("menu");
        yield* promise(() => name.click());
        yield* promise(() => menu.waitFor());
        yield* server.stop;
        const without = yield* startPico(home, serverDir, [ui, keysUi]);
        yield* gone(window);
        expect(yield* promise(() => menu.isVisible())).toBe(false);
        expect(yield* promise(() => sidebarToggle(window).isVisible())).toBe(false);
        yield* settled(boxOf(onlyPanel(window)), ({ x, width }) => x === 8 && width === 984);
        yield* without.stop;
        yield* startPico(home, serverDir, [ui, keysUi, todo, swatchUi]);
        yield* settled(shown(window), (is) => is);
        yield* widthsAre(window, 310, 674);
        yield* promise(() => sidebar(window).getByLabel("Swatch A").waitFor());

        yield* promise(() => name.click());
        yield* promise(() => menu.waitFor());
        yield* shortcut(window);
        yield* gone(window);
        expect(yield* promise(() => menu.isVisible())).toBe(false);
        expect(yield* onToggle(window)).toBe(true);

        yield* promise(() => sidebarToggle(window).click());
        yield* promise(() => name.waitFor());
        yield* promise(() => name.click());
        yield* promise(() => menu.waitFor());
        yield* promise(() => sidebarToggle(window).focus());
        yield* promise(() => window.page.keyboard.press("Enter"));
        yield* gone(window);
        expect(yield* promise(() => menu.isVisible())).toBe(false);
      }).pipe(Effect.scoped),
    120_000,
  );

  it.effect(
    "closes the menu of its name, and gives the focus to its button, when the sidebars offered drop from two to one",
    () =>
      Effect.gen(function* () {
        const { home, serverDir } = yield* picoHome;
        const { ui, todo, swatchUi } = yield* Fixtures;
        const server = yield* startPico(home, serverDir, [ui, todo, swatchUi]);
        const window = yield* launch(home, yield* tempDir);
        yield* pickSidebar(window, list);
        const menu = window.page.getByRole("menu");
        yield* promise(() => sidebar(window).getByRole("button", { name: list }).click());
        yield* promise(() => menu.waitFor());
        yield* server.stop;
        yield* startPico(home, serverDir, [ui, todo]);
        yield* settled(
          promise(() => sidebar(window).getByRole("button", { name: list }).count()),
          (n) => n === 0,
        );
        expect(yield* promise(() => menu.isVisible())).toBe(false);
        expect(yield* onToggle(window)).toBe(true);
      }).pipe(Effect.scoped),
    120_000,
  );

  it.effect(
    "gives the focus to its button when the name it had focus on stops being a button with the menu closed, as the sidebars offered drop from two to one",
    () =>
      Effect.gen(function* () {
        const { home, serverDir } = yield* picoHome;
        const { ui, todo, swatchUi } = yield* Fixtures;
        const server = yield* startPico(home, serverDir, [ui, todo, swatchUi]);
        const window = yield* launch(home, yield* tempDir);
        yield* pickSidebar(window, list);
        const name = sidebar(window).getByRole("button", { name: list });
        yield* promise(() => name.focus());
        yield* server.stop;
        yield* startPico(home, serverDir, [ui, todo]);
        yield* settled(
          promise(() => name.count()),
          (n) => n === 0,
        );
        expect(yield* onToggle(window)).toBe(true);
      }).pipe(Effect.scoped),
    120_000,
  );

  it.effect(
    "takes no dragged tab, though a click has just been in it, counts as no Panel, and stays while its Feature opens from a Panel's + menu as a tab that drags like any other",
    () =>
      Effect.gen(function* () {
        const { home, serverDir } = yield* picoHome;
        const { ui, todo, swatchUi } = yield* Fixtures;
        yield* startPico(home, serverDir, [ui, todo, swatchUi]);
        const window = yield* launch(home, yield* tempDir);
        yield* resize(window, 1000, 700);
        yield* openFromMenu(window, swatch);
        const close = window.page.getByRole("button", { name: "Close Panel" });
        const dropAt = (x: number) => drag(window, tabIn(window, swatch), { x, y: 300 });
        const one = [[`${swatch} *`]];

        yield* pickSidebar(window, list);
        yield* widthsAre(window, 264, 720);
        expect(yield* promise(() => close.isVisible())).toBe(false);
        for (const x of [132, 2]) {
          yield* dropAt(x);
          expect(yield* panels(window)).toStrictEqual(one);
        }

        yield* newSpace(window);
        // A new Space starts with the sidebar of the one it was made from.
        yield* promise(() => todoList(sidebar(window)).waitFor());
        yield* promise(() => sidebar(window).getByRole("textbox", { name: "New todo" }).click());
        expect(yield* promise(() => onlyPanel(window).getAttribute("class"))).toContain(
          "dv-active-group",
        );
        yield* click(window.page.locator(".pico-spaces"), "Space 1");
        yield* laidOut(window);
        const chip = yield* boxOf(
          window.page.getByRole("button", { name: "Space 2", exact: true }),
        );
        yield* drag(window, tabIn(window, swatch), {
          x: chip.x + chip.width / 2,
          y: chip.y + chip.height / 2,
        });
        yield* settled(spaces(window), (titles) => titles[1] === "Space 2 *");
        expect(yield* panels(window)).toStrictEqual(one);
        yield* promise(() => todoList(sidebar(window)).waitFor());

        yield* openFromMenu(window, list);
        yield* settled(panels(window), (all) => all[0]?.length === 2);
        expect(yield* panels(window)).toStrictEqual([[swatch, `${list} *`]]);
        yield* laidOut(window);
        const content = yield* contentOf(window);
        yield* drag(window, tabIn(window, list), {
          x: content.x + content.width - 10,
          y: content.y + content.height / 2,
        });
        yield* settled(panels(window), (all) => all.length === 2);
        expect(yield* panels(window)).toStrictEqual([[`${swatch} *`], [`${list} *`]]);
        yield* promise(() => todoList(sidebar(window)).waitFor());

        yield* settled(
          promise(() => close.count()),
          (n) => n === 2,
        );
        yield* promise(() =>
          panelWith(window, list).locator(".dv-tabs-and-actions-container").hover(),
        );
        yield* promise(() =>
          panelWith(window, list).getByRole("button", { name: "Close Panel" }).click(),
        );
        yield* settled(panels(window), (all) => all.length === 1);
        expect(yield* panels(window)).toStrictEqual(one);
        expect(yield* shown(window)).toBe(true);
        expect(yield* promise(() => close.isVisible())).toBe(false);
      }).pipe(Effect.scoped),
    120_000,
  );
});
