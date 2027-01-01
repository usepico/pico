import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { Locator } from "playwright";
import { tempDir } from "@usepico/kernel/testing";
import { Theme } from "@usepico/ui/client";
import { picoHome } from "@usepico/ui-page/testing";
import { BuiltApp, type Window } from "../test/electron.ts";
import {
  boxOf,
  click,
  dragRun,
  launch,
  newSpace,
  openFromMenu,
  panels,
  pickSidebar,
  promise,
  resize,
  settled,
  shownIn,
  sidebar,
  statusOf,
  tabIn,
  todoList,
} from "../test/layout-window.ts";
import { panelWith } from "../test/panel-with.ts";
import { agentAt, Fixtures, startPico } from "../test/plugins.ts";

const listPanel = (window: Window) => panelWith(window, "acme/todo/list");
const itemPanel = (window: Window) => panelWith(window, "acme/todo/item");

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
            const groups = [
              ...document.querySelectorAll(".pico-space-dock:not([hidden]) .dv-groupview"),
            ];
            const [first, second] = groups.map((group) => group.getBoundingClientRect());
            return {
              radius: [
                ...new Set(groups.map((group) => getComputedStyle(group).borderTopLeftRadius)),
              ].join(),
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
        const root = yield* shownIn(window, 0);
        const sizing = yield* promise(() =>
          Promise.all(
            [root, list].map((element) =>
              element.evaluate((each) => getComputedStyle(each).boxSizing),
            ),
          ),
        );
        expect(sizing).toStrictEqual(["border-box", "content-box"]);
        const style = (target: Locator, property: string) =>
          promise(() =>
            target.evaluate(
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
        expect(yield* style(window.page.locator("body"), "background-color")).toBe(dark("sidebar"));
        expect(yield* style(listPanel(window), "background-color")).toBe(dark("background"));

        const lone = yield* promise(() =>
          tabIn(window, 1, "acme/todo/item").evaluate(
            (tab) => getComputedStyle(tab).backgroundColor,
          ),
        );
        expect(lone).toBe("rgba(0, 0, 0, 0)");
        yield* click(list, "walk dog");
        yield* settled(panels(window), (shown) => shown[1]?.length === 2);
        const active = yield* promise(() =>
          itemPanel(window)
            .locator(".dv-active-tab")
            .evaluate((tab) => getComputedStyle(tab).backgroundColor),
        );
        expect(active).not.toBe("rgba(0, 0, 0, 0)");
        const idleTab = itemPanel(window).locator(".dv-tab:not(.dv-active-tab)");
        yield* promise(() => idleTab.hover());
        yield* promise(() =>
          itemPanel(window)
            .locator(".dv-active-tab")
            .getByRole("button", { name: "Close acme/todo/item" })
            .click(),
        );
        yield* settled(panels(window), (shown) => shown[1]?.length === 1);
        expect(
          yield* promise(() =>
            itemPanel(window)
              .locator(".dv-tab")
              .evaluate((tab) => getComputedStyle(tab).backgroundColor),
          ),
        ).toBe("rgba(0, 0, 0, 0)");
      }).pipe(Effect.scoped),
    120_000,
  );

  it.effect(
    "marks its page for a title bar drawn over it on macOS alone, and drags the window by the strip's empty part there and nowhere else",
    () =>
      Effect.gen(function* () {
        const { home, serverDir } = yield* picoHome;
        const { ui, todo } = yield* Fixtures;
        yield* startPico(home, serverDir, [ui, todo]);
        const window = yield* launch(home, yield* tempDir);
        yield* settled(panels(window), (shown) => shown.length === 1);
        const regions = () =>
          promise(() =>
            window.page.evaluate(() =>
              [".pico-bar", ".pico-space-add", ".pico-sidebar-toggle", ".pico-space-chips"].map(
                (selector) =>
                  getComputedStyle(
                    document.querySelector(selector) ?? document.body,
                  ).getPropertyValue("-webkit-app-region"),
              ),
            ),
          );
        const overlay = process.platform === "darwin";
        const mark = () =>
          promise(() => window.page.locator("html").getAttribute("data-title-bar"));
        const dragging = ["drag", "no-drag", "no-drag", "no-drag"];
        const nothing = ["none", "none", "none", "none"];
        expect(yield* mark()).toBe(overlay ? "overlay" : null);
        expect(yield* regions()).toStrictEqual(overlay ? dragging : nothing);
        yield* promise(() =>
          window.page.evaluate((marked) => {
            if (marked) document.documentElement.removeAttribute("data-title-bar");
            else document.documentElement.setAttribute("data-title-bar", "overlay");
          }, overlay),
        );
        expect(yield* regions()).toStrictEqual(overlay ? nothing : dragging);
      }).pipe(Effect.scoped),
    120_000,
  );

  it.effect(
    "keeps the connection line in view and 40 px of the strip to drag the window by, with 12 Spaces at 800 x 600, connected or not",
    () =>
      Effect.gen(function* () {
        const { home, serverDir } = yield* picoHome;
        const { ui, todo } = yield* Fixtures;
        const server = yield* startPico(home, serverDir, [ui, todo]);
        const window = yield* launch(home, yield* tempDir);
        yield* promise(() =>
          window.page.evaluate(() =>
            document.documentElement.setAttribute("data-title-bar", "overlay"),
          ),
        );
        yield* resize(window, 800, 600);
        for (let n = 1; n < 12; n += 1) yield* newSpace(window);
        yield* settled(
          promise(() => window.page.locator(".pico-space").count()),
          (n) => n === 12,
        );
        expect(yield* dragRun(window)).toBeGreaterThanOrEqual(40);

        yield* server.stop;
        yield* settled(statusOf(window), (status) => status === "Disconnected");
        const line = window.page.locator(".pico-connection-line");
        yield* settled(
          promise(() => line.evaluate((element) => getComputedStyle(element).visibility)),
          (visibility) => visibility === "visible",
        );
        const { width, clipped } = yield* promise(() =>
          line.evaluate((element) => ({
            width: element.getBoundingClientRect().width,
            clipped: element.scrollWidth > element.clientWidth,
          })),
        );
        expect(width).toBeGreaterThan(200);
        expect(clipped).toBe(true);
        expect(yield* dragRun(window)).toBeGreaterThanOrEqual(40);
        const noDrag = yield* promise(() =>
          window.page
            .locator(".pico-connection")
            .evaluate((element) =>
              getComputedStyle(element).getPropertyValue("-webkit-app-region"),
            ),
        );
        expect(noDrag).toBe("drag");
      }).pipe(Effect.scoped),
    120_000,
  );

  it.effect(
    "shows a Space's or a tab's close button on hover or keyboard focus and not after a click, with the title of a Space clear of it, and a Panel's on the hover of its head alone, with a cross on a tab as large as the one on a Space",
    () =>
      Effect.gen(function* () {
        const { home, serverDir } = yield* picoHome;
        const { ui, todo } = yield* Fixtures;
        const server = yield* startPico(home, serverDir, [ui, todo]);
        const agent = yield* agentAt(server);
        yield* agent.add("buy milk");
        yield* agent.add("walk dog");
        const window = yield* launch(home, yield* tempDir);
        const { page } = window;
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* openFromMenu(window, 0, "acme/todo/list");
        const list = todoList(yield* shownIn(window, 0));
        yield* click(list, "buy milk");
        yield* click(list, "walk dog");
        yield* settled(panels(window), (shown) => shown[1]?.length === 2);
        yield* newSpace(window);
        yield* promise(() => page.getByRole("button", { name: "Space 1", exact: true }).click());
        yield* settled(panels(window), (shown) => shown[1]?.length === 2);
        const opacity = (locator: Locator, expected: "0" | "1") =>
          settled(
            promise(() => locator.evaluate((element) => getComputedStyle(element).opacity)),
            (value) => value === expected,
          );
        const closeSpace = page.getByRole("button", { name: "Close Space 1" });
        const chip = page.getByRole("button", { name: "Space 1", exact: true });
        yield* promise(() => chip.click());
        yield* promise(() => page.mouse.move(700, 400));
        yield* opacity(closeSpace, "0");
        yield* promise(() => chip.hover());
        yield* opacity(closeSpace, "1");
        yield* promise(() => page.mouse.move(700, 400));
        yield* opacity(closeSpace, "0");
        yield* promise(() => chip.focus());
        yield* promise(() => page.keyboard.press("Tab"));
        yield* opacity(closeSpace, "1");

        const tab = itemPanel(window).locator(".dv-active-tab");
        const closeTab = tab.locator(".dv-default-tab-action .pico-icon");
        yield* promise(() => tab.click());
        yield* promise(() => page.mouse.move(700, 400));
        yield* settled(
          promise(() => closeTab.evaluate((element) => getComputedStyle(element).opacity)),
          (value) => value === "0",
        );
        yield* promise(() => tab.hover());
        yield* opacity(closeTab, "1");

        const closePanel = itemPanel(window).getByRole("button", { name: "Close Panel" });
        yield* promise(() => page.mouse.move(700, 400));
        const body = yield* boxOf(itemPanel(window));
        yield* promise(() => page.mouse.move(body.x + 40, body.y + body.height / 2));
        yield* opacity(closePanel, "0");
        yield* promise(() => page.mouse.move(body.x + body.width - 100, body.y + 22));
        yield* opacity(closePanel, "1");

        const cross = (locator: Locator) =>
          promise(() =>
            locator.evaluate((element) => {
              const box = element.getBoundingClientRect();
              return Math.round(box.width * 10) / 10;
            }),
          );
        yield* promise(() => chip.hover());
        const [spaceCross, tabCross] = [
          yield* cross(closeSpace.locator("use")),
          yield* cross(closeTab.locator("use")),
        ];
        expect(tabCross).toBeGreaterThan(0);
        expect(Math.abs(tabCross - spaceCross)).toBeLessThan(0.3);
        const textEnd = yield* promise(() =>
          chip.evaluate((title) => {
            const range = document.createRange();
            range.selectNodeContents(title);
            return range.getBoundingClientRect().right;
          }),
        );
        expect(textEnd).toBeLessThanOrEqual((yield* boxOf(closeSpace)).x);
      }).pipe(Effect.scoped),
    120_000,
  );

  it.effect(
    "shrinks the tabs of a Panel, the active one last, to 44 px each before cutting one or offering dockview's menu of tabs, at 800 x 600",
    () =>
      Effect.gen(function* () {
        const { home, serverDir } = yield* picoHome;
        const { ui, todo } = yield* Fixtures;
        const server = yield* startPico(home, serverDir, [ui, todo]);
        const agent = yield* agentAt(server);
        const titles = ["buy milk", "walk dog", "mow lawn", "pay rent", "call mum", "book flights"];
        for (const title of titles) yield* agent.add(title);
        const window = yield* launch(home, yield* tempDir);
        yield* resize(window, 800, 600);
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* openFromMenu(window, 0, "acme/todo/list");
        const list = todoList(yield* shownIn(window, 0));
        for (const title of titles) yield* click(list, title);
        yield* settled(panels(window), (shown) => shown[1]?.length === titles.length);
        const measured = yield* promise(() =>
          itemPanel(window).evaluate((group) => {
            const strip = group.querySelector(".dv-tabs-container")?.getBoundingClientRect();
            const tabs = [...group.querySelectorAll(".dv-tab")].map((tab) => ({
              box: tab.getBoundingClientRect(),
              active: tab.classList.contains("dv-active-tab"),
            }));
            return {
              widths: tabs.map(({ box }) => Math.round(box.width)),
              active: tabs.findIndex(({ active }) => active),
              cut: tabs.some(
                ({ box }) =>
                  box.left < (strip?.left ?? 0) - 0.5 || box.right > (strip?.right ?? 0) + 0.5,
              ),
              menu: group.querySelector(".dv-tabs-overflow-dropdown-default") !== null,
            };
          }),
        );
        expect(measured.cut).toBe(false);
        expect(measured.menu).toBe(false);
        expect(Math.min(...measured.widths)).toBeGreaterThanOrEqual(44);
        expect(measured.widths[measured.active]).toBeGreaterThan(Math.min(...measured.widths));
        expect(Math.max(...measured.widths)).toBeLessThan(220);
      }).pipe(Effect.scoped),
    120_000,
  );

  it.effect(
    "gives the close button of a Panel a place of its own beside dockview's menu of tabs and the + button of a lone long title, so a click on the menu opens it and closes no Panel, and one on the button closes it",
    () =>
      Effect.gen(function* () {
        const { home, serverDir } = yield* picoHome;
        const { ui, todo } = yield* Fixtures;
        const server = yield* startPico(home, serverDir, [ui, todo]);
        const agent = yield* agentAt(server);
        const titles = Array.from({ length: 16 }, (_, i) => `errand ${i + 1}`);
        for (const title of titles) yield* agent.add(title);
        const window = yield* launch(home, yield* tempDir);
        const { page } = window;
        yield* resize(window, 800, 600);
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* openFromMenu(window, 0, "acme/todo/list");
        const list = todoList(yield* shownIn(window, 0));
        for (const title of titles) yield* click(list, title);
        yield* settled(panels(window), (shown) => shown[1]?.length === titles.length);
        const head = itemPanel(window).locator(".dv-tabs-and-actions-container");
        yield* promise(() => head.hover());
        const dropdown = itemPanel(window).locator(".dv-tabs-overflow-dropdown-default");
        const close = itemPanel(window).getByRole("button", { name: "Close Panel" });
        const [menu, cross] = [yield* boxOf(dropdown), yield* boxOf(close)];
        expect(menu.x + menu.width).toBeLessThanOrEqual(cross.x + 0.5);
        yield* promise(() => dropdown.click());
        yield* promise(() => page.locator(".dv-tabs-overflow-container").waitFor());
        expect((yield* panels(window)).length).toBe(2);

        const long = `errand with a title of ${"very ".repeat(40)}long`;
        yield* agent.add(long);
        yield* newSpace(window);
        yield* openFromMenu(window, 0, "acme/todo/list");
        yield* click(todoList(yield* shownIn(window, 0)), long);
        yield* settled(panels(window), (shown) => shown[1]?.length === 1);
        const lone = itemPanel(window);
        yield* promise(() => lone.locator(".dv-tabs-and-actions-container").hover());
        const [add, closeLone, group] = [
          yield* boxOf(lone.getByRole("button", { name: "Open a tab" })),
          yield* boxOf(lone.getByRole("button", { name: "Close Panel" })),
          yield* boxOf(lone),
        ];
        expect(add.x + add.width).toBeLessThanOrEqual(closeLone.x + 0.5);
        expect(closeLone.x + closeLone.width).toBeLessThanOrEqual(group.x + group.width + 0.5);
        yield* promise(() => lone.getByRole("button", { name: "Close Panel" }).click());
        yield* settled(panels(window), (shown) => shown.length === 1);
      }).pipe(Effect.scoped),
    120_000,
  );

  it.effect(
    "draws the menu with the prototype's shadow in each appearance, the chosen sidebar's check at the end of its row, and the menu popping in unless motion is reduced",
    () =>
      Effect.gen(function* () {
        const { home, serverDir } = yield* picoHome;
        const { ui, todo, swatchUi } = yield* Fixtures;
        yield* startPico(home, serverDir, [ui, todo, swatchUi]);
        const window = yield* launch(home, yield* tempDir);
        const { page } = window;
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* pickSidebar(window, "acme/todo/list");
        yield* promise(() =>
          sidebar(window).getByRole("button", { name: "acme/todo/list" }).click(),
        );
        const menu = page.getByRole("menu");
        yield* promise(() => menu.waitFor());
        const shadow = (target: Locator) =>
          promise(() =>
            target.evaluate((element) =>
              getComputedStyle(element)
                .boxShadow.split(/,\s(?![^(]*\))/u)
                .filter((layer) => !layer.startsWith("rgba(0, 0, 0, 0)")),
            ),
          );
        const focused = [] as Array<unknown>;
        const looks = [] as Array<ReadonlyArray<ReadonlyArray<string>>>;
        for (const scheme of ["dark", "light"] as const) {
          yield* promise(() => page.emulateMedia({ colorScheme: scheme }));
          looks.push([yield* shadow(menu)]);
          yield* promise(() => page.keyboard.press("ArrowDown"));
          focused.push(
            yield* promise(() =>
              page.evaluate(() => {
                const item = document.activeElement;
                const style = getComputedStyle(item ?? document.body);
                const probe = document.body.appendChild(document.createElement("i"));
                probe.style.outlineColor = "var(--ring)";
                const ring = getComputedStyle(probe).outlineColor;
                probe.remove();
                return {
                  item: item?.textContent,
                  outline: `${style.outlineStyle} ${style.outlineWidth}`,
                  isRing: style.outlineColor === ring,
                };
              }),
            ),
          );
        }
        expect(focused).toStrictEqual(
          ["acme/swatch-a-ui/swatch", "acme/todo/list"].map((item) => ({
            item,
            outline: "solid 2px",
            isRing: true,
          })),
        );
        expect(looks).toStrictEqual([
          [
            [
              "rgba(255, 255, 255, 0.08) 0px 0px 0px 1px inset",
              "rgba(0, 0, 0, 0.75) 0px 12px 36px -8px",
            ],
          ],
          [["rgba(20, 20, 40, 0.08) 0px 0px 0px 1px", "rgba(20, 20, 40, 0.24) 0px 12px 36px -8px"]],
        ]);

        yield* promise(() =>
          menu.evaluate((element) =>
            Promise.all(element.getAnimations().map((animation) => animation.finished)),
          ),
        );
        const rows = yield* promise(() =>
          menu.getByRole("menuitemradio").evaluateAll((items) =>
            items.map((item) => {
              const row = item.getBoundingClientRect();
              const icon = item.querySelector("svg")?.getBoundingClientRect();
              return {
                text: item.textContent,
                checked: item.getAttribute("aria-checked"),
                height: row.height,
                minHeight: getComputedStyle(item).minHeight,
                paddingLeft: getComputedStyle(item).paddingLeft,
                checkEnds: icon === undefined ? null : Math.round(row.right - icon.right),
              };
            }),
          ),
        );
        expect(rows).toStrictEqual([
          {
            text: "acme/todo/list",
            checked: "true",
            height: 32,
            minHeight: "32px",
            paddingLeft: "9px",
            checkEnds: 9,
          },
          {
            text: "acme/swatch-a-ui/swatch",
            checked: "false",
            height: 32,
            minHeight: "32px",
            paddingLeft: "9px",
            checkEnds: null,
          },
        ]);

        const animation = () =>
          promise(() =>
            menu.evaluate((element) => {
              const style = getComputedStyle(element);
              return [style.animationName, style.animationDuration];
            }),
          );
        yield* promise(() => page.emulateMedia({ reducedMotion: "no-preference" }));
        expect(yield* animation()).toStrictEqual(["pico-pop", "0.16s"]);
        yield* promise(() => page.emulateMedia({ reducedMotion: "reduce" }));
        expect(yield* animation()).toStrictEqual(["pico-pop", "1e-05s"]);
      }).pipe(Effect.scoped),
    120_000,
  );

  it.effect(
    "draws the area where a dragged tab lands over the whole Panel, its head included, with the Panel's corners",
    () =>
      Effect.gen(function* () {
        const { home, serverDir } = yield* picoHome;
        const { ui, todo } = yield* Fixtures;
        const server = yield* startPico(home, serverDir, [ui, todo]);
        const agent = yield* agentAt(server);
        yield* agent.add("buy milk");
        yield* agent.add("walk dog");
        const window = yield* launch(home, yield* tempDir);
        const { page } = window;
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* openFromMenu(window, 0, "acme/todo/list");
        const list = todoList(yield* shownIn(window, 0));
        yield* click(list, "buy milk");
        yield* click(list, "walk dog");
        yield* settled(panels(window), (shown) => shown[1]?.length === 2);
        const from = yield* boxOf(itemPanel(window).locator(".dv-tab:not(.dv-active-tab)"));
        const target = yield* boxOf(listPanel(window));
        yield* promise(async () => {
          await page.mouse.move(from.x + 10, from.y + from.height / 2);
          await page.mouse.down();
          await page.mouse.move(from.x + 20, from.y + from.height / 2 + 10, { steps: 3 });
          await page.mouse.move(target.x + target.width - 30, target.y + target.height / 2, {
            steps: 15,
          });
          await page.waitForTimeout(300);
        });
        const area = yield* promise(() =>
          page.evaluate(() => {
            const zone = document.querySelector(".dv-drop-target-dropzone");
            const selection = document.querySelector(".dv-drop-target-selection");
            return {
              top: selection?.getBoundingClientRect().top,
              bottom: selection?.getBoundingClientRect().bottom,
              radius: getComputedStyle(zone ?? document.body).borderTopLeftRadius,
              clips: getComputedStyle(zone ?? document.body).overflow,
            };
          }),
        );
        yield* promise(() => page.mouse.up());
        expect(area).toStrictEqual({
          top: target.y,
          bottom: target.y + target.height,
          radius: "12px",
          clips: "hidden",
        });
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
