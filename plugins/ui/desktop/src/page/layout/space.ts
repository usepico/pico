import {
  createDockview,
  DefaultTab,
  type DockviewApi,
  type DockviewGroupPanel,
  type IDockviewGroupPanel,
  type IDockviewPanel,
  type SerializedDockview,
  themeLight,
  type DockviewTheme,
  type IWatermarkRenderer,
} from "dockview";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { element } from "@usepico/ui-page/element";
import type { TabRoots } from "@usepico/ui-page/roots";
import { decodeTab, identityOf, type Tab } from "@usepico/ui-page/tab";
import { icon } from "@usepico/ui-page/icons";
import type { Limits } from "../service/layout-store.ts";
import { gap } from "./presets/boxes.ts";
import { applyLimits, releaseLimits } from "./presets/limits.ts";
import { followShares } from "./presets/shares.ts";
import {
  hidSidebar,
  savedDock,
  showedSidebar,
  sidebarComponent,
  sidebarContent,
} from "./sidebar/sidebar.ts";

export const TabId = Schema.String.pipe(Schema.brand("TabId"));
export type TabId = typeof TabId.Type;

export const GroupId = Schema.String.pipe(Schema.brand("GroupId"));
export type GroupId = typeof GroupId.Type;

export const noGroup = GroupId.make("");

export const groupIdOf = (group: IDockviewGroupPanel) => GroupId.make(group.id);

// A Space is a dockview of Panels, which dockview calls groups, each holding tabs, which it calls
// panels. A tab's dockview panel id is the tab's id and its params are the tab.
export interface Space {
  readonly id: string;
  title: string;
  readonly element: HTMLElement;
  readonly api: DockviewApi;
  // The ids of its Panels, most recently focused first.
  recent: ReadonlyArray<string>;
  // Whether the user hid its sidebar, which can be out of view for another reason too.
  sidebarHidden: boolean;
  // Whether it shows the layouts to start from, until a tab opens in it or one is chosen.
  blank: boolean;
  // The limits of its Panels by their ids, which dockview does not save with its layout.
  readonly limits: Record<string, Limits>;
}

// What of a Space the layout stores.
export interface SavedSpace {
  readonly id: string;
  readonly dock: SerializedDockview;
  readonly recent: ReadonlyArray<string>;
  readonly blank: boolean;
  readonly limits: Readonly<Record<string, Limits>>;
}

export const savedSpace = (space: Space): SavedSpace => ({
  id: space.id,
  dock: savedDock(space),
  recent: space.recent,
  blank: space.blank,
  limits: { ...space.limits },
});

// A tab that left its Panel for good, with the place it had.
export interface Gone {
  readonly id: string;
  readonly tab: Tab;
  readonly title: string;
  readonly panel: string;
  readonly index: number;
}

export const firstFree = (titles: ReadonlyArray<string>) => {
  let n = 1;
  while (titles.includes(`Space ${n}`)) n += 1;
  return `Space ${n}`;
};

export const tabComponent = "tab";

export const openTabCommand = "pico/ui/open-tab";

export const reopenCommand = "pico/ui/reopen-closed";

export const tabOf = (panel: IDockviewPanel) => decodeTab(panel.params);

// Panels sit 8 px apart, which is the gap between the Panels and the sidebar too.
const theme: DockviewTheme = { ...themeLight, gap, dndPanelOverlay: "group" };

const isPanel = (group: DockviewGroupPanel) => group.api.location.type === "grid";

// Its Panels alone: dockview counts the sidebar among its groups.
const groupsOf = (space: Space) => space.api.groups.filter(isPanel);

// What the Panel's close button does: a Space keeps at least one Panel.
export const closePanel = (space: Space, group: DockviewGroupPanel) => {
  const closes = groupsOf(space).length > 1;
  if (closes) {
    releaseLimits(space.api, space.limits, group);
    space.api.removeGroup(group);
  }
  return closes;
};

// The + button of a Panel, which opens its menu of tabs.
export const addButtonOf = (group: DockviewGroupPanel) =>
  group.element.querySelector<HTMLElement>(".pico-panel-add");

// The Panels of space, most recently focused first, with what each tab shows and its identity.
export const panelsOf = (space: Space) => {
  const rank = (group: DockviewGroupPanel) => {
    const at = space.recent.indexOf(group.id);
    return at === -1 ? space.recent.length : at;
  };
  const [first, ...rest] = groupsOf(space)
    .toSorted((a, b) => rank(a) - rank(b))
    .map((group) => ({
      id: groupIdOf(group),
      active: group.activePanel === undefined ? undefined : TabId.make(group.activePanel.id),
      tabs: group.panels.flatMap((panel) =>
        Option.match(tabOf(panel), {
          onNone: () => [],
          onSome: (tab) => [{ id: TabId.make(panel.id), ...tab, identity: identityOf(tab) }],
        }),
      ),
    }));
  return first === undefined ? undefined : ([first, ...rest] as const);
};

// Makes a Space in parent, laid out from saved when given. Each tab shows its content from roots;
// each Panel has a + button that calls menu and, while the Space has more than one Panel, a button
// that closes it; the sidebar has a button with its Feature's name that calls sidebarMenu. changed
// runs after every change dockview makes, a change of focused Panel among them, and removed after a
// tab leaves, with where it was when a Panel held it. A tab dragged to another Panel is not removed.
export const makeSpace = ({
  watermark,
  id,
  title,
  parent,
  roots,
  show,
  menu,
  sidebarMenu,
  marked,
  changed,
  removed,
  newPanelId,
  saved,
}: {
  // What an empty Panel shows.
  readonly watermark: (space: () => Space | undefined) => IWatermarkRenderer;
  readonly id: string;
  readonly title: string;
  readonly parent: HTMLElement;
  readonly roots: TabRoots;
  readonly show: (tab: string, shown: Tab) => void;
  readonly menu: (space: Space, group: DockviewGroupPanel, anchor: HTMLElement) => void;
  readonly sidebarMenu: (space: Space, anchor: HTMLElement) => void;
  readonly marked: (tab: string) => boolean;
  readonly changed: () => void;
  readonly removed: (gone: Gone | undefined) => void;
  readonly newPanelId: () => string;
  readonly saved?: Omit<SavedSpace, "id"> | undefined;
}): Space => {
  // Shown until the Spaces are shown, so that dockview lays it out at its real size.
  const holder = element("div", "pico-space-dock");
  holder.classList.toggle("pico-no-sidebar", saved === undefined || !showedSidebar(saved.dock));
  parent.append(holder);
  let made: Space | undefined;
  const space: Space = {
    id,
    title,
    element: holder,
    recent: [],
    sidebarHidden: saved !== undefined && hidSidebar(saved.dock),
    blank: saved?.blank ?? false,
    limits: { ...saved?.limits },
    api: createDockview(holder, {
      theme,
      defaultRenderer: "always",
      closeEmptyGroups: false,
      groupIdGenerator: newPanelId,
      disableFloatingGroups: true,
      noPanelsOverlay: "emptyGroup",
      createWatermarkComponent: () => watermark(() => made),
      defaultTabComponent: "tab",
      createTabComponent: ({ id: tab }) => {
        const shown = new DefaultTab();
        shown.element.querySelector(".dv-default-tab-action")?.replaceChildren(icon("x"));
        shown.element.dataset["tabId"] = tab;
        shown.element.dataset["testid"] = "ui-desktop/tab";
        shown.element.toggleAttribute("data-unsaved", marked(tab));
        return shown;
      },
      createComponent: ({ id: tab, name }) =>
        name === sidebarComponent
          ? sidebarContent({
              content: roots.elementOf(tab),
              show: (shown) => show(tab, shown),
              menu: (anchor) => sidebarMenu(space, anchor),
            })
          : {
              element: roots.elementOf(tab),
              init: ({ params }) => {
                Option.map(decodeTab(params), (shown) => show(tab, shown));
              },
            },
      createLeftHeaderActionComponent: (group) => {
        const add = element("button", "pico-panel-add");
        add.append(icon("plus"));
        add.setAttribute("aria-label", "Open a tab");
        add.setAttribute("aria-haspopup", "menu");
        add.dataset["command"] = openTabCommand;
        add.addEventListener("click", () => menu(space, group, add));
        return { element: add, init: () => {}, dispose: () => {} };
      },
      createRightHeaderActionComponent: (group) => {
        const close = element("button", "pico-panel-close");
        close.append(icon("x"));
        close.setAttribute("aria-label", "Close Panel");
        close.addEventListener("click", () => void closePanel(space, group));
        const shown = () => {
          close.hidden = groupsOf(space).length < 2;
        };
        const watching = space.api.onDidLayoutChange(shown);
        shown();
        return { element: close, init: shown, dispose: () => watching.dispose() };
      },
    }),
  };
  made = space;
  space.api.onDidActiveGroupChange((group) => {
    if (group === undefined) return;
    if (isPanel(group))
      space.recent = [group.id, ...space.recent.filter((each) => each !== group.id)];
    // Where a tab opens next stays marked while the user works in the sidebar.
    else
      groupsOf(space)
        .find((each) => each.id === space.recent[0])
        ?.api.setActive();
  });
  space.api.onDidRemoveGroup((group) => {
    space.recent = space.recent.filter((each) => each !== group.id);
  });
  const places = new Map<string, { readonly panel: string; readonly index: number }>();
  const noted = () => {
    places.clear();
    for (const group of groupsOf(space))
      group.panels.forEach((each, index) => places.set(each.id, { panel: group.id, index }));
  };
  space.api.onDidAddPanel(noted);
  space.api.onDidRemovePanel((panel) => {
    const place = places.get(panel.id);
    const tab = Option.getOrUndefined(tabOf(panel));
    noted();
    removed(
      place === undefined || tab === undefined
        ? undefined
        : { id: panel.id, tab, title: panel.title ?? "", ...place },
    );
  });
  space.api.onDidLayoutChange(() => {
    noted();
    changed();
  });
  // dockview reports no layout change when the sidebar's edge is dragged.
  space.api.onDidAddGroup((group) => {
    if (!isPanel(group)) group.api.onDidDimensionsChange(changed);
  });
  if (saved !== undefined) {
    try {
      space.api.fromJSON(saved.dock);
    } catch (error) {
      space.api.dispose();
      holder.remove();
      throw error;
    }
    const groups = new Set(groupsOf(space).map((group) => group.id));
    space.recent = saved.recent.filter((group) => groups.has(group));
    applyLimits(space.api, space.limits);
  }
  followShares(space, changed);
  return space;
};
