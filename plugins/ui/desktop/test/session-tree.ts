import type * as Duration from "effect/Duration";
import type { Locator } from "playwright";
import type { Window } from "./electron.ts";
import { treeOf } from "./session-menus.ts";
import { promise, settled } from "./window-tabs.ts";

export const rowTestId = "workspaces-ui/session-row";
export const openerTestId = "workspaces-ui/session-opener";
export const foldTestId = "workspaces-ui/group-fold";

// Every row has the same test id, and the id of its session is on the buttons inside.
export const rowsIn = (tree: Locator) => tree.getByTestId(rowTestId);

export const rowOf = (tree: Locator, session: string) =>
  rowsIn(tree).filter({ has: tree.page().locator(`[data-session="${session}"]`) });

export const openersIn = (tree: Locator) => tree.getByTestId(openerTestId);

export const openerOf = (tree: Locator, session: string) =>
  rowOf(tree, session).getByTestId(openerTestId);

export const foldsIn = (tree: Locator) => tree.getByTestId(foldTestId);

// Waits until the tree draws a group, whatever it is called.
export const groupDrawn = (window: Window, within: Duration.Input = "30 seconds") =>
  settled(
    promise(() => foldsIn(treeOf(window)).filter({ visible: true }).count()),
    (count) => count > 0,
    within,
  );
