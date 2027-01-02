import type { Locator } from "playwright";
import type { Window } from "./electron.ts";
import { panelGroup } from "./window-tabs.ts";

// The Panel of the Space on screen that holds a tab with this title, found by that tab and not by
// its place among the Panels.
export const panelWith = ({ page }: Window, tab: string): Locator =>
  page
    .locator(`.pico-space-dock:not([hidden]) ${panelGroup}`)
    .filter({ has: page.getByRole("tab", { name: tab, exact: true }) });

// The Panel of the Space on screen that holds no tab, such as the only Panel of a window that starts empty.
export const emptyPanel = ({ page }: Window): Locator =>
  page
    .locator(`.pico-space-dock:not([hidden]) ${panelGroup}`)
    .filter({ hasNot: page.getByRole("tab") });

// The Panel of the Space on screen that holds no tab with this title, such as the second Panel of a window whose first holds the tree.
export const panelWithout = ({ page }: Window, tab: string): Locator =>
  page
    .locator(`.pico-space-dock:not([hidden]) ${panelGroup}`)
    .filter({ hasNot: page.getByRole("tab", { name: tab, exact: true }) });
