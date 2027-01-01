import type { Page } from "playwright";

// The option of the @ list whose label is exactly this, not one whose label or detail only contains it.
export const optionLabeled = (page: Page, label: string) =>
  page.getByTestId("composer-ui/option").filter({ has: page.getByText(label, { exact: true }) });
