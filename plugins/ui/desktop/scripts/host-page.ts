// @effect-diagnostics globalTimers:off
import type { ElectronApplication, Page } from "playwright";

// The window holds the page of a host and the app's own page, and Playwright lists them in no order a test can count on.
// This is the first page of a host, whose address is the app's scheme.
export const hostPageOf = async (app: ElectronApplication): Promise<Page> => {
  for (;;) {
    const found = app.windows().find((each) => each.url().startsWith("app://pico/"));
    if (found !== undefined) return found;
    await Promise.race([app.waitForEvent("window"), new Promise((done) => setTimeout(done, 50))]);
  }
};
