import type { Page } from "playwright";

const panel = ".pico-space-dock:not([hidden]) .dv-groupview:not(.dv-edge-group)";

// Opens a tab from the + of the first Panel, the way a person picks it from the New tab box.
export const openTab = async (page: Page, title: string) => {
  await page.locator(panel).getByRole("button", { name: "Open a tab" }).click();
  await page
    .getByRole("option", { name: new RegExp(`^${title}`, "u") })
    .or(page.getByRole("menuitem", { name: title, exact: true }))
    .click();
};

// Presses the key with Mod held, and again until a handler of the window takes it: the handlers start a moment
// after the window shows.
export const press = async (page: Page, key: string) => {
  for (let tries = 0; tries < 100; tries += 1) {
    const taken = await page.evaluate((each) => {
      const mac = navigator.platform.startsWith("Mac");
      const event = new KeyboardEvent("keydown", {
        key: each,
        ctrlKey: !mac,
        metaKey: mac,
        bubbles: true,
        cancelable: true,
      });
      document.body.dispatchEvent(event);
      return event.defaultPrevented;
    }, key);
    if (taken) return;
    await page.waitForTimeout(100);
  }
  throw new Error(`no handler took Mod+${key}`);
};
