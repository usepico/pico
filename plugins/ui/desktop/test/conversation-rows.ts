import type { Locator, Page } from "playwright";

const rowTestId = "conversation-ui/row";

const pageOf = (scope: Page | Locator) => ("page" in scope ? scope.page() : scope);

// Every row of the conversations inside the scope.
export const rowsIn = (scope: Page | Locator) => scope.getByTestId(rowTestId);

// The rows of one type, such as "pico/conversation-ui/steps".
export const rowsOfType = (scope: Page | Locator, type: string) =>
  rowsIn(scope).and(pageOf(scope).locator(`[data-type="${type}"]`));

// The row that holds the entry at this seq.
export const rowWithSeq = (scope: Page | Locator, seq: number) =>
  rowsIn(scope).and(pageOf(scope).locator(`[data-seqs~="${seq}"]`));

// The two batches of work of the session in `s1EntriesShown`, found by the seq of a tool result each holds.
export const firstBatch = (scope: Page | Locator) => rowWithSeq(scope, 5);
export const secondBatch = (scope: Page | Locator) => rowWithSeq(scope, 15);
