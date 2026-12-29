import * as Effect from "effect/Effect";
import type { Anchor, makeMenu, Row } from "@usepico/ui-page/menu";
import { offerLayoutCommands } from "./commands.ts";
import { listenForPointers } from "./pointer.ts";
import type { makeRenaming } from "./rename.ts";
import type { makeReopen } from "./closed/reopen.ts";
import type { Space } from "./space.ts";

// A Panel narrower than this has no room for a second one beside it.
const splitWidth = 568;

const tabRows = (tab: {
  readonly tabs: number;
  readonly width: number;
  readonly reopen: string;
  readonly canReopen: boolean;
  readonly others: ReadonlyArray<{ readonly id: string; readonly title: string }>;
  readonly close: () => void;
  readonly closeOthers: () => void;
  readonly split: () => void;
  readonly reopenClosed: () => void;
  readonly moveTo: (to: { readonly space: string } | "new") => void;
}): ReadonlyArray<Row> => [
  { _tag: "Item", label: "Close", choose: tab.close },
  { _tag: "Item", label: "Close others", disabled: tab.tabs < 2, choose: tab.closeOthers },
  { _tag: "Separator" },
  {
    _tag: "Item",
    label: "Split right",
    disabled: tab.tabs < 2 || tab.width < splitWidth,
    choose: tab.split,
  },
  { _tag: "Item", label: tab.reopen, disabled: !tab.canReopen, choose: tab.reopenClosed },
  { _tag: "Separator" },
  { _tag: "Note", tone: "notice", text: "Move to" },
  ...tab.others.map(({ id, title }): Row => ({
    _tag: "Item",
    label: title,
    choose: () => tab.moveTo({ space: id }),
  })),
  { _tag: "Item", label: "New Space", choose: () => tab.moveTo("new") },
];

const spaceRows = (space: {
  readonly spaces: number;
  readonly rename: () => void;
  readonly close: () => void;
}): ReadonlyArray<Row> => [
  { _tag: "Item", label: "Rename", choose: space.rename },
  { _tag: "Item", label: "Close", disabled: space.spaces < 2, choose: space.close },
];

// The menus of a tab and of a Space chip, and the close that a tab's menu and a middle click share.
export const makeContextMenus = ({
  menu,
  spaces,
  spaceOfTab,
  reopening,
  renaming,
  moveTab,
  closeSpace,
}: {
  readonly menu: ReturnType<typeof makeMenu>;
  readonly spaces: () => ReadonlyArray<Space>;
  readonly spaceOfTab: (id: string) => Space | undefined;
  readonly reopening: Effect.Success<ReturnType<typeof makeReopen>>;
  readonly renaming: ReturnType<typeof makeRenaming>;
  readonly moveTab: (id: string, to: { readonly space: string } | "new") => void;
  readonly closeSpace: (id: string) => void;
}) => {
  const closeTab = (id: string) => spaceOfTab(id)?.api.getPanel(id)?.api.close();
  return {
    closeTab,
    tab: (id: string, at: Anchor) => {
      const space = spaceOfTab(id);
      if (space?.api.getPanel(id) === undefined) return;
      menu.showRows(at, () => {
        const panel = space.api.getPanel(id);
        if (panel === undefined) return [];
        return tabRows({
          tabs: panel.group.panels.length,
          width: panel.group.api.width,
          reopen: reopening.label(),
          canReopen: reopening.canReopen(),
          others: spaces().filter((each) => each !== space),
          close: () => closeTab(id),
          closeOthers: () => {
            for (const other of panel.group.panels.filter((each) => each.id !== id))
              other.api.close();
          },
          split: () => {
            const right = space.api.addGroup({ referenceGroup: panel.group, direction: "right" });
            panel.api.moveTo({ group: right });
          },
          reopenClosed: () => reopening.reopenNewest(),
          moveTo: (to) => moveTab(id, to),
        });
      });
    },
    space: (id: string, at: Anchor) =>
      menu.showRows(at, () =>
        spaceRows({
          spaces: spaces().length,
          rename: () => renaming.start(id),
          close: () => closeSpace(id),
        }),
      ),
  };
};

// Offers the window's commands and opens the menus of tabs and Spaces, at a right click or the menu key.
export const serveMenus = (
  window: Parameters<typeof makeContextMenus>[0] &
    Omit<Parameters<typeof offerLayoutCommands>[0], "menus">,
) =>
  Effect.gen(function* () {
    const menus = makeContextMenus(window);
    yield* offerLayoutCommands({ ...window, menus });
    yield* listenForPointers({
      close: ({ kind, id }) => (kind === "tab" ? menus.closeTab(id) : window.closeSpace(id)),
      menu: ({ kind, id }, at) => (kind === "tab" ? menus.tab(id, at) : menus.space(id, at)),
    });
  });
