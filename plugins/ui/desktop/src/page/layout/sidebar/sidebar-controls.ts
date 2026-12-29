import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { element } from "@usepico/ui-page/element";
import type { Plugin } from "@usepico/ui-page/front-end";
import { type makeMenu, sidebarsOf } from "@usepico/ui-page/menu";
import { identityOf, type Tab } from "@usepico/ui-page/tab";
import { nameOf } from "@usepico/ui-page/titles";
import { icon } from "@usepico/ui-page/icons";
import { addSidebar, setSidebarMenu, setSidebarShown, sidebarOf } from "./sidebar.ts";
import { type Space, tabOf } from "../space.ts";

const toggleSidebarCommand = "pico/ui/toggle-sidebar";

interface Offered {
  readonly tab: Tab;
  readonly title: string;
}

// What the user picks and hides the Spaces' sidebars with: a button and a toggle for the current Space,
// and the menu of each sidebar's name.
export const makeSidebarControls = ({
  spaces,
  current,
  menu,
  newId,
  changed,
}: {
  readonly spaces: () => ReadonlyArray<Space>;
  readonly current: () => Space | undefined;
  readonly menu: ReturnType<typeof makeMenu>;
  readonly newId: () => string;
  readonly changed: () => void;
}) => {
  // Undefined until the window has its first plugin list, and until then a saved sidebar shows.
  let offered: ReadonlyArray<Offered> | undefined;
  let plugins: ReadonlyArray<Plugin> = [];
  const canShow = (space: Space) =>
    offered === undefined ? sidebarOf(space) !== undefined : offered.length > 0;

  const button = element("button", "pico-sidebar-toggle");
  button.setAttribute("aria-label", "Toggle sidebar");
  button.dataset["command"] = toggleSidebarCommand;
  button.append(icon("panel-left"));

  const refresh = () => {
    const hasMenu = (offered?.length ?? 0) > 1;
    const lost = spaces().map((space) => [
      setSidebarShown(space, canShow(space) && !space.sidebarHidden),
      setSidebarMenu(space, hasMenu, menu.isOpenOn),
    ]);
    const tookFocus = lost.flat().includes(true);
    const space = current();
    if (space === undefined) return;
    const has = sidebarOf(space) !== undefined;
    button.hidden = !canShow(space);
    button.setAttribute("aria-pressed", String(has && !space.sidebarHidden));
    button.setAttribute("aria-haspopup", has ? "false" : "menu");
    const chip = document.querySelector<HTMLElement>('.pico-spaces [aria-pressed="true"]');
    if (lost.some(([, menuLost]) => menuLost)) menu.hide();
    if (tookFocus) (button.hidden ? chip : button)?.focus();
  };

  const setHidden = (space: Space, hidden: boolean) => {
    space.sidebarHidden = hidden;
    refresh();
    changed();
  };

  const choose = (space: Space, { tab, title }: Offered) => {
    const panel = sidebarOf(space);
    if (panel === undefined) addSidebar(space, newId(), tab, title);
    else {
      panel.api.updateParameters(tab);
      panel.api.setTitle(title);
    }
    setHidden(space, false);
  };

  // Sets the sidebar of a Space the way a person's pick would, or hides it for a layout with none.
  const setTo = (space: Space, tab: Tab | null) => {
    if (tab === null) setHidden(space, true);
    else choose(space, { tab, title: nameOf(plugins, tab.feature) });
  };

  // Gives a new Space the sidebar of the Space it is made from, shown or hidden as there.
  const copy = (from: Space, to: Space) => {
    const panel = sidebarOf(from);
    const tab = panel === undefined ? undefined : Option.getOrUndefined(tabOf(panel));
    if (panel !== undefined && tab !== undefined) addSidebar(to, newId(), tab, panel.title ?? "");
    to.sidebarHidden = from.sidebarHidden;
    refresh();
  };

  const isShown = (space: Space, { tab }: Offered) => {
    const panel = sidebarOf(space);
    const shown = panel === undefined ? undefined : Option.getOrUndefined(tabOf(panel));
    return shown !== undefined && identityOf(shown) === identityOf(tab);
  };

  const showMenu = (space: Space, anchor: HTMLElement) =>
    menu.showRows(anchor, () =>
      (offered ?? []).map((each) => ({
        _tag: "Item",
        label: each.title,
        checked: isShown(space, each),
        choose: () => choose(space, each),
      })),
    );

  const toggle = () => {
    const space = current();
    if (space === undefined || !canShow(space)) return;
    menu.hide();
    if (sidebarOf(space) === undefined) showMenu(space, button);
    else setHidden(space, !space.sidebarHidden);
  };
  button.addEventListener("click", toggle);
  return {
    button,
    commands: [
      {
        plugin: "pico/ui",
        id: toggleSidebarCommand,
        label: "Toggle sidebar",
        run: Effect.sync(toggle),
      },
    ],
    // The Feature the current Space's sidebar is set to show, also while it is hidden.
    chosen: (): Tab | null => {
      const space = current();
      const panel = space === undefined ? undefined : sidebarOf(space);
      return (panel && Option.getOrNull(tabOf(panel))) ?? null;
    },
    showMenu,
    refresh,
    setTo,
    copy,
    titleOf: (space: Space) =>
      canShow(space) && !space.sidebarHidden ? sidebarOf(space)?.title : undefined,
    offer: (list: ReadonlyArray<Plugin>) => {
      plugins = list;
      offered = sidebarsOf(plugins).map((tab) => ({ tab, title: nameOf(plugins, tab.feature) }));
      for (const space of spaces())
        for (const each of offered)
          if (isShown(space, each)) sidebarOf(space)?.api.setTitle(each.title);
      refresh();
    },
  };
};
