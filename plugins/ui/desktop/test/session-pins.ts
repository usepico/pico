import * as Effect from "effect/Effect";
import { type Window } from "./electron.ts";
import { promise, settled } from "./layout-window.ts";
import { treeOf } from "./session-menus.ts";
import { openerTestId, openerOf, rowOf as rowInTree } from "./session-tree.ts";

export const sections = (window: Window) =>
  promise(() =>
    treeOf(window)
      .locator("section")
      .evaluateAll(
        (all, opener) =>
          all.map((section) => ({
            title: section.getAttribute("aria-label") ?? "",
            rows: [...section.querySelectorAll(`[data-testid="${opener}"]`)].map(
              (button) => button.getAttribute("data-session") ?? "",
            ),
          })),
        openerTestId,
      ),
  );

export const pinnedRows = (window: Window) =>
  Effect.map(sections(window), (all) => all.find(({ title }) => title === "Pinned")?.rows ?? []);

export const rowOf = (window: Window, session: string) => rowInTree(treeOf(window), session);

// A right click on the row, and the menu entry, as a person does it.
export const pickFromMenu = (window: Window, session: string, entry: string) =>
  promise(async () => {
    await openerOf(treeOf(window), session).click({ button: "right" });
    await window.page.getByRole("menuitem", { name: entry, exact: true }).click();
  });

export const choose = (window: Window, label: string) =>
  promise(async () => {
    await treeOf(window).getByRole("button", { name: "Group sessions" }).click();
    await window.page.getByRole("menuitemradio", { name: label, exact: true }).click();
  });

export const sessionsPinned = (window: Window, ids: ReadonlyArray<string>) =>
  settled(pinnedRows(window), (rows) => rows.join() === ids.join(), "30 seconds");
