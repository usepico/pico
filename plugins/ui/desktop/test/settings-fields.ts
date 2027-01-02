import type { Locator, Page } from "playwright";

const fieldId = "settings-ui/field";

// The control, button or switch that a Settings row or the save bar names with data-field, inside `within`.
export const fieldOf = (page: Page, name: string, within: Locator | Page = page) =>
  within.getByTestId(fieldId).and(page.locator(`[data-field="${name}"]`));
