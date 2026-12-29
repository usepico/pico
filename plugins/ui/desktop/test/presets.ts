// What a person sees and does with the layouts a Space can start from, in the desktop window.
import * as Effect from "effect/Effect";
import type { Window } from "./electron.ts";
import { promise, settled } from "./layout-window.ts";

const panelGroup = ".pico-space-dock:not([hidden]) .dv-groupview:not(.dv-edge-group)";

// Each Panel of the current Space with its box, rounded, and the titles of its tabs.
export const boxes = ({ page }: Window) =>
  promise(() =>
    page.evaluate(
      (selector) =>
        [...document.querySelectorAll<HTMLElement>(selector)].map((group) => {
          const box = group.getBoundingClientRect();
          return {
            x: Math.round(box.x),
            y: Math.round(box.y),
            width: Math.round(box.width),
            height: Math.round(box.height),
            tabs: [...group.querySelectorAll(".dv-tab")].map((tab) =>
              tab.getAttribute("aria-label"),
            ),
          };
        }),
      panelGroup,
    ),
  );

// The widths of the Panels of the current Space, left to right.
export const widths = (window: Window) =>
  Effect.map(boxes(window), (each) => each.toSorted((a, b) => a.x - b.x).map(({ width }) => width));

// Opens the chevron beside the strip's + and chooses the row.
export const newSpaceFrom = ({ page }: Window, layout: string) =>
  promise(async () => {
    await page.getByRole("button", { name: "New Space from a layout" }).click();
    await page
      .getByRole("menuitem")
      .filter({
        has: page.locator(".pico-menu-label", {
          hasText: new RegExp(`^${layout}$`, "u"),
        }),
      })
      .click();
  });

// Presses the strip's + and waits for the Space it makes.
export const newBlankSpace = ({ page }: Window) =>
  promise(async () => {
    await page.getByRole("button", { name: "New Space", exact: true }).click();
  });

// Waits until the Panels' widths satisfy check, since dockview lays out a moment after a resize.
export const widthsSettle = (window: Window, check: (each: ReadonlyArray<number>) => boolean) =>
  settled(widths(window), check);

// Gives the page a viewport of this size, which a window may not have on a smaller display.
export const viewport = ({ page }: Window, width: number, height: number) =>
  promise(async () => {
    const session = await page.context().newCDPSession(page);
    await session.send("Emulation.setDeviceMetricsOverride", {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: false,
    });
  });

// Drags the sash between the first two Panels of the current Space, which sit side by side, by dx pixels.
export const dragSash = (window: Window, dx: number) =>
  Effect.gen(function* () {
    const [left, right] = (yield* boxes(window)).toSorted((a, b) => a.x - b.x);
    if (left === undefined || right === undefined) return yield* Effect.die("no two Panels");
    const x = (left.x + left.width + right.x) / 2;
    const y = left.y + left.height / 2;
    yield* promise(async () => {
      await window.page.mouse.move(x, y);
      await window.page.mouse.down();
      await window.page.mouse.move(x + dx, y, { steps: 12 });
      await window.page.mouse.up();
    });
  });

// Drags the sash under the topmost Panel of the current Space by dy pixels.
export const dragColumnSash = (window: Window, dy: number) =>
  Effect.gen(function* () {
    const [top] = (yield* boxes(window)).toSorted((a, b) => a.y - b.y);
    if (top === undefined) return yield* Effect.die("no Panel");
    const x = top.x + top.width / 2;
    const y = top.y + top.height + 4;
    yield* promise(async () => {
      await window.page.mouse.move(x, y);
      await window.page.mouse.down();
      await window.page.mouse.move(x, y + dy, { steps: 12 });
      await window.page.mouse.up();
    });
  });

// The name of the sidebar the current Space shows, or none.
export const sidebarShown = ({ page }: Window) =>
  promise(() =>
    page
      .locator(".pico-space-dock:not([hidden]) .pico-sidebar:not([hidden]) .pico-sidebar-name")
      .allInnerTexts(),
  );

// Waits for the sidebar the current Space shows to have this name, since the name reads as empty until the page has positioned the sidebar.
export const sidebarIs = (window: Window, names: ReadonlyArray<string>) =>
  settled(sidebarShown(window), (shown) => shown.join() === names.join());

type Page = typeof globalThis & {
  readonly hooks: {
    readonly storedLayout: () => Promise<string | undefined>;
    readonly setStoredLayout: (value: string) => Promise<void>;
  };
};

// The layout the window stored for its home, once it has stored one.
export const storedLayout = ({ page }: Window) =>
  promise(async () => {
    await page.waitForFunction(() => "hooks" in globalThis);
    return page.evaluate(() => (globalThis as Page).hooks.storedLayout());
  });

export const setStoredLayout = ({ page }: Window, value: string) =>
  promise(async () => {
    await page.waitForFunction(() => "hooks" in globalThis);
    await page.evaluate((text) => (globalThis as Page).hooks.setStoredLayout(text), value);
  });

// The text of the empty Panels of the current Space, which is what a blank or an empty Panel shows.
export const emptyPanels = ({ page }: Window) =>
  promise(() => page.locator(".pico-space-dock:not([hidden]) .pico-empty").allInnerTexts());
