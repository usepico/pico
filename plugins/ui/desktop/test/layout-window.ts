// Opens the desktop app on a test home and reads and drives its Spaces, Panels and tabs the way a
// person sees and uses them.
import { expect } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import type { Locator } from "playwright";
import { tempDir } from "@usepico/kernel/testing";
import { BuiltApp, envWith, openApp, type Window } from "./electron.ts";
import type { Hooks } from "./layout-page.ts";
import {
  chosen,
  panelGroup,
  openFromMenu,
  openFromTree,
  onlyPanel,
  panels,
  promise,
  sessionRow,
  settled,
  tabIn,
} from "./window-tabs.ts";

export {
  chosen,
  openFromMenu,
  openFromTree,
  onlyPanel,
  panels,
  promise,
  sessionRow,
  settled,
  tabIn,
};

export const launch = (home: string, userData: string, { hidden = false } = {}) =>
  Effect.gen(function* () {
    return yield* openApp(yield* BuiltApp, {
      userData,
      args: ["--home", home],
      env: envWith(yield* tempDir),
      hidden,
    });
  });

// The text of a message field, as a textarea's value held it: its lines are the children of the field.
export const textIn = (field: Locator) =>
  field.evaluate((element) => [...element.children].map((line) => line.textContent).join("\n"));

export const fieldValue = (field: Locator) => promise(() => textIn(field));

export const texts = (locator: Locator) => promise(() => locator.allInnerTexts());

// Runs in the page, so it uses nothing outside itself. A step of a fold is a row inside a row, and each skips its contents on its own.
const innerTextsLifted = (elements: Array<Element>) =>
  elements.map((element) => {
    const skipping: Array<HTMLElement> = [];
    for (let each: HTMLElement | null = element as HTMLElement; each; each = each.parentElement) {
      if (getComputedStyle(each).contentVisibility === "auto") skipping.push(each);
    }
    const before = skipping.map((each) => each.style.contentVisibility);
    for (const each of skipping) each.style.contentVisibility = "visible";
    const text = (element as HTMLElement).innerText;
    skipping.forEach((each, at) => (each.style.contentVisibility = before[at] ?? ""));
    return text;
  });

// innerText of each match, read while it and the rows around it are not skipped for being far from the view.
export const textsInRows = (locator: Locator) =>
  promise(() => locator.evaluateAll(innerTextsLifted));

// The one match's innerText, read the same way. Like innerText(), it waits for the match and fails on none or several.
export const textInRows = (locator: Locator) =>
  promise(async () => {
    await locator.waitFor({ state: "attached" });
    const [text] = await locator.evaluateAll(innerTextsLifted);
    return text as string;
  });

// Scrolls the element into view, as a person would to read it, and waits until the browser draws it:
// a row far from the view skips its contents, so they have no box.
export const scrolledTo = (locator: Locator) =>
  Effect.andThen(
    promise(() => locator.scrollIntoViewIfNeeded()),
    settled(
      promise(() =>
        locator.evaluate((each) => each.checkVisibility({ contentVisibilityAuto: true })),
      ),
      Boolean,
    ),
  );

// Each Space's title, with the current one marked.
export const spaces = ({ page }: Window) =>
  promise(() =>
    page
      .locator(".pico-space-title")
      .evaluateAll((titles) =>
        titles.map(
          (title) =>
            `${title.textContent}${title.getAttribute("aria-pressed") === "true" ? " *" : ""}`,
        ),
      ),
  );

// Waits for these tabs, as a tab gets its title a moment after it opens.
export const showsPanels = (window: Window, expected: ReadonlyArray<ReadonlyArray<string>>) =>
  settled(panels(window), (shown) => Equal.equals(shown, expected));

// Every Space, shown or not, in the order of the strip: its title, whether it is shown, and each Panel's size
// and tabs. A Space's dock is the one that carries its id.
export const layoutOf = ({ page }: Window) =>
  promise(() =>
    page.evaluate(
      (panelGroups) =>
        [
          ...document.querySelectorAll<HTMLElement>('[data-testid="ui-desktop/space-title"]'),
        ].flatMap((title) => {
          const id = title.closest<HTMLElement>(".pico-space")?.dataset["space"];
          const dock = document.querySelector<HTMLElement>(`.pico-space-dock[data-space="${id}"]`);
          return dock === null
            ? []
            : [
                {
                  title: title.textContent,
                  shown: !dock.hidden,
                  panels: [...dock.querySelectorAll<HTMLElement>(panelGroups)].map((group) => ({
                    width: group.parentElement?.style.width,
                    height: group.parentElement?.style.height,
                    tabs: [...group.querySelectorAll(".dv-tab")].map(
                      (tab) =>
                        `${tab.getAttribute("aria-label")}${tab.classList.contains("dv-active-tab") ? " *" : ""}`,
                    ),
                  })),
                },
              ];
        }),
      panelGroup,
    ),
  );

export const resize = ({ app }: Window, width: number, height: number) =>
  promise(() =>
    app.evaluate(
      ({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0]?.setContentSize(...size),
      [width, height] as const,
    ),
  );

const sectionGap = 8;

export const resizedTo = (win: Window, width: number, height: number) =>
  Effect.gen(function* () {
    const read = () =>
      promise(() =>
        win.page.evaluate(() => {
          const shown = [
            ...document.querySelectorAll<HTMLElement>('section[aria-label^="Session "]'),
          ].filter((section) => section.getClientRects().length > 0);
          const box = shown[0]?.getBoundingClientRect();
          return {
            shown: shown.length,
            width: window.innerWidth,
            height: window.innerHeight,
            right: box ? window.innerWidth - box.right : Number.NaN,
            bottom: box ? window.innerHeight - box.bottom : Number.NaN,
            client:
              shown[0]?.querySelector<HTMLElement>('[aria-label="Conversation"]')?.clientHeight ??
              0,
          };
        }),
      );
    yield* resize(win, width, height);
    yield* settled(
      read(),
      (now) =>
        now.shown === 1 &&
        now.width === width &&
        now.height === height &&
        Math.abs(now.right - sectionGap) <= 1 &&
        Math.abs(now.bottom - sectionGap) <= 1,
      "15 seconds",
    );
    let last = -1;
    let same = 0;
    let now = yield* read();
    for (let tries = 0; tries < 120 && same < 3; tries++) {
      yield* Effect.sleep("150 millis");
      now = yield* read();
      same = now.client === last ? same + 1 : 0;
      last = now.client;
    }
    expect(
      same,
      `the conversation kept changing height after a resize: window ${now.width}x${now.height}, right ${now.right}, bottom ${now.bottom}, clientHeight ${now.client}`,
    ).toBe(3);
  });

export const stillScroll = (scroller: Locator, atTop = false, quiet = 4) =>
  Effect.gen(function* () {
    let last: number | undefined;
    let same = 0;
    for (let tries = 0; tries < 120 && same < quiet; tries++) {
      const now = yield* promise(() =>
        scroller.evaluate((each, top) => {
          if (top) each.scrollTop = -each.scrollHeight;
          return each.scrollTop;
        }, atTop),
      );
      same = now === last ? same + 1 : 0;
      last = now;
      yield* Effect.sleep("150 millis");
    }
    expect(same, `the conversation kept scrolling by itself: ${last}`).toBeGreaterThanOrEqual(
      quiet,
    );
  });

export const focusIsOn = (button: Locator) =>
  promise(() => button.evaluate((each) => each === each.ownerDocument.activeElement));

export const sidebarToggle = ({ page }: Window) =>
  page.getByRole("button", { name: "Toggle sidebar" });

export const sidebar = ({ page }: Window) =>
  page.locator(".pico-space-dock:not([hidden])").getByRole("region", { name: "Sidebar" });

// Picks the current Space's first sidebar.
export const pickSidebar = (window: Window, feature: string) =>
  promise(async () => {
    await sidebarToggle(window).click();
    await window.page.getByRole("menuitemradio", { name: feature, exact: true }).click();
  });

// Presses an entry of the menu that the name of the current Space's sidebar opens.
export const sidebarMenu = (window: Window, entry: string) =>
  promise(async () => {
    await sidebar(window).getByTestId("ui-desktop/sidebar-name").click();
    await window.page.getByRole("menu").getByText(entry, { exact: true }).click();
  });

export const newSpace = ({ page }: Window) =>
  promise(() => page.getByRole("button", { name: "New Space", exact: true }).click());

// The New tab box reveals a tab that is open already, so a second tab of one session comes from moving the tree.
export const moveToNewSpace = (window: Window, title: string) =>
  promise(async () => {
    await tabIn(window, title).click({ button: "right" });
    await window.page.getByTestId("ui-page/menu").getByText("New Space", { exact: true }).click();
  });

// The content of the tab active in a Panel of the current Space, the only one by default, which dockview
// draws over the Panel.
export const shownIn = (window: Window, group: Locator = onlyPanel(window)) =>
  Effect.map(
    promise(async () => {
      const id = await group.locator(".dv-tab.dv-active-tab").getAttribute("data-tab-panel-id");
      const count = await group.count();
      if (count !== 1) throw new Error(`expected one Panel, the locator matches ${count}`);
      return id;
    }),
    (id) => window.page.locator(`.pico-tab[data-tab="${id}"]`),
  );

// The tab, among those of the Panels, whose content holds the element.
export const tabShowing = ({ page }: Window, element: Locator) =>
  Effect.map(
    promise(() => element.evaluate((each) => each.closest(".pico-tab")?.getAttribute("data-tab"))),
    (id) => page.locator(`.dv-tab[data-tab-panel-id="${id}"]`),
  );

// The Panel whose active tab's content holds the element, for Panels whose tabs share a title.
export const panelShowing = (window: Window, element: Locator) =>
  Effect.map(tabShowing(window, element), (tab) =>
    window.page.locator(`.pico-space-dock:not([hidden]) ${panelGroup}`).filter({ has: tab }),
  );

export const closeTab = (window: Window, element: Locator) =>
  Effect.flatMap(tabShowing(window, element), (tab) =>
    promise(() => tab.getByRole("button", { name: /^Close/u }).click()),
  );

export const waitFor = (locator: Locator) => promise(() => locator.waitFor());

export const todoList = (where: Locator) => where.getByRole("region", { name: "Todos" });

export const click = (where: Locator, name: string) =>
  promise(() => where.getByRole("button", { name, exact: true }).click());

export const boxOf = (locator: Locator) =>
  promise(async () => {
    const box = await locator.boundingBox();
    if (box === null) throw new Error("the element is not shown");
    return box;
  });

// Drags tab by its title onto the point at, the way a mouse does.
export const drag = (
  { page }: Window,
  tab: Locator,
  at: { readonly x: number; readonly y: number },
) =>
  Effect.flatMap(boxOf(tab), (from) =>
    promise(async () => {
      await page.mouse.move(from.x + 10, from.y + from.height / 2);
      await page.mouse.down();
      await page.mouse.move(from.x + 20, from.y + from.height / 2 + 10, { steps: 3 });
      await page.mouse.move(at.x, at.y, { steps: 15 });
      await page.waitForTimeout(150);
      await page.mouse.move(at.x + 1, at.y, { steps: 2 });
      await page.mouse.up();
    }),
  );

export const contentOf = (window: Window, group: Locator = onlyPanel(window)) =>
  boxOf(group.locator(".dv-content-container"));

export const layersOf = ({ page }: Window) =>
  promise((): Promise<Hooks["layers"]> =>
    page.evaluate(() => (globalThis as unknown as { hooks: Hooks }).hooks.layers),
  );

// Whether each function of effect that a plugin left in got, by plugin, is the window's own.
export const effectOf = ({ page }: Window) =>
  promise(() =>
    page.evaluate(() => {
      const { hooks, got } = globalThis as unknown as {
        readonly hooks: Hooks;
        readonly got: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
      };
      return Object.fromEntries(
        Object.entries(got).map(([plugin, functions]) => [
          plugin,
          Object.fromEntries(
            Object.entries(functions).map(([name, given]) => [name, given === hooks.effect[name]]),
          ),
        ]),
      );
    }),
  );

// The Call and Subscribe requests the window sends pico/server, as "Call acme/todo/add".
export const requestsSent = ({ page }: Window) =>
  Effect.sync(() => {
    const sent: Array<string> = [];
    page.on("websocket", (socket) =>
      socket.on("framesent", ({ payload }) => {
        for (const [, tag, action] of String(payload).matchAll(
          /"tag":"(Call|Subscribe)".*?"action":"([^"]+)"/gu,
        ))
          sent.push(`${tag} ${action}`);
      }),
    );
    return sent;
  });

// The window asks pico/server which plugins are on and for the todo plugin's data, never to keep
// its layout.
export const onlyPluginData = (sent: ReadonlyArray<string>) =>
  expect(new Set(sent)).toStrictEqual(
    new Set(["Call pico/daemon/plugins", "Subscribe acme/todo/watch"]),
  );

// What the window says of its connection: its line at the end of the strip is empty while connected, and
// the strip is there once the layout is shown.
export const statusOf = ({ page }: Window) =>
  promise(async () => {
    await page.locator(".pico-bar").waitFor();
    const line = (await page.locator("#root").textContent()) ?? "";
    return line === ""
      ? "Connected"
      : line.startsWith("Disconnected")
        ? "Disconnected"
        : "Connecting";
  });

// The longest run of points, from the sidebar toggle to the window's right edge along the middle of the
// strip, that drag the window: the strip's drag region less the rectangles of its no-drag elements,
// each cut to the boxes around it that clip their overflow.
export const dragRun = ({ page }: Window) =>
  promise(() =>
    page.evaluate(() => {
      const bar = document.querySelector(".pico-bar");
      const toggle = document.querySelector(".pico-sidebar-toggle");
      if (bar === null) throw new Error("the window has no strip");
      const region = (element: Element) =>
        getComputedStyle(element).getPropertyValue("-webkit-app-region");
      const middle = bar.getBoundingClientRect().top + bar.getBoundingClientRect().height / 2;
      const blocked = [...bar.querySelectorAll("*")]
        .filter(
          (element) =>
            region(element) === "no-drag" &&
            (element.parentElement === null || region(element.parentElement) !== "no-drag"),
        )
        .map((element) => {
          let { left, right, top, bottom } = element.getBoundingClientRect();
          for (let up = element.parentElement; up !== null; up = up.parentElement) {
            if (getComputedStyle(up).overflowX === "visible") continue;
            const clip = up.getBoundingClientRect();
            left = Math.max(left, clip.left);
            right = Math.min(right, clip.right);
          }
          return { left, right, top, bottom };
        });
      let longest = 0;
      let run = 0;
      const start =
        toggle === null || (toggle as HTMLElement).hidden
          ? 0
          : toggle.getBoundingClientRect().right;
      for (let x = Math.ceil(start); x < innerWidth; x += 1) {
        const covered = blocked.some(
          (box) => box.left <= x && x < box.right && box.top <= middle && middle <= box.bottom,
        );
        run = covered || region(bar) !== "drag" ? 0 : run + 1;
        longest = Math.max(longest, run);
      }
      return longest;
    }),
  );
