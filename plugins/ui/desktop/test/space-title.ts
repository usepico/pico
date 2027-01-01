import type { Page } from "playwright";

// The button of the Space with this title in the strip, whose default titles are "Space 1", "Space 2" and so on.
export const spaceTitled = (page: Page, title: string) =>
  page.getByTestId("ui-desktop/space-title").filter({ hasText: new RegExp(`^${title}$`, "u") });
