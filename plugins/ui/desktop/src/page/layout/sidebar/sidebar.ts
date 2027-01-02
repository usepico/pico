import type { IContentRenderer, IDockviewPanel, SerializedDockview } from "dockview";
import * as Option from "effect/Option";
import { element } from "@usepico/ui-page/element";
import { decodeTab, type Tab } from "@usepico/ui-page/tab";
import { icon } from "@usepico/ui-page/icons";
import type { Space } from "../space.ts";

// A Space's sidebar is dockview's left edge group, which keeps its width in pixels. It holds one
// dockview panel, whose params are the tab the sidebar shows.
const edge = "left";
const groupId = "sidebar";

export const sidebarSize = 268;

export const sidebarComponent = "sidebar";

export const sidebarOf = ({ api }: Space): IDockviewPanel | undefined =>
  api.groups.find((group) => group.id === groupId)?.activePanel;

export const addSidebar = ({ api }: Space, id: string, tab: Tab, title: string) => {
  api.addEdgeGroup(edge, {
    id: groupId,
    initialSize: sidebarSize,
    minimumSize: 220,
    maximumSize: 424,
  });
  const { group } = api.addPanel({
    id,
    component: sidebarComponent,
    title,
    params: tab,
    position: { referenceGroup: groupId },
  });
  group.header.hidden = true;
  group.locked = "no-drop-target";
};

// Shows the sidebar, or takes it out of view, and answers whether that took keyboard focus away.
export const setSidebarShown = (space: Space, shown: boolean): boolean => {
  const content = sidebarOf(space)?.view.content.element;
  space.element.classList.toggle("pico-no-sidebar", content === undefined || !shown);
  if (content === undefined) return false;
  const focused = content.contains(document.activeElement);
  content.hidden = !shown;
  space.api.setEdgeGroupVisible(edge, shown);
  return focused && !shown;
};

export const hidSidebar = (dock: SerializedDockview) => dock.edgeGroups?.[edge]?.visible === false;

export const showedSidebar = (dock: SerializedDockview) =>
  dock.edgeGroups?.[edge]?.visible === true;

// The layout to save, with the sidebar as the user left it even while no plugin offers one.
export const savedDock = ({ api, sidebarHidden }: Space): SerializedDockview => {
  const dock = api.toJSON();
  for (const panel of Object.values(dock.panels)) delete panel.tabComponent;
  const sidebar = dock.edgeGroups?.[edge];
  return sidebar === undefined
    ? dock
    : { ...dock, edgeGroups: { [edge]: { ...sidebar, visible: !sidebarHidden } } };
};

const naming = new WeakMap<
  HTMLElement,
  (menu: boolean, holdsMenu: (name: HTMLElement) => boolean) => boolean
>();

// Makes the sidebar's name a button that opens the menu of sidebars, or a plain title while there is
// only one sidebar to choose, and answers whether a button that went away had keyboard focus or
// held the open menu.
export const setSidebarMenu = (
  space: Space,
  menu: boolean,
  holdsMenu: (name: HTMLElement) => boolean,
): boolean => {
  const content = sidebarOf(space)?.view.content.element;
  return content === undefined ? false : (naming.get(content)?.(menu, holdsMenu) ?? false);
};

// The title of its dockview panel above its content, which is a button that calls menu while
// setSidebarMenu says there is a menu to open.
export const sidebarContent = ({
  content,
  show,
  menu,
}: {
  readonly content: HTMLElement;
  readonly show: (tab: Tab) => void;
  readonly menu: (anchor: HTMLElement) => void;
}): IContentRenderer => {
  const sidebar = element("section", "pico-sidebar");
  sidebar.setAttribute("aria-label", "Sidebar");
  sidebar.dataset["testid"] = "ui-desktop/sidebar";
  const head = element("div", "pico-sidebar-head");
  const label = element("span", "");
  let hasMenu = false;
  const draw = () => {
    if (!hasMenu) {
      const plain = element("h2", "pico-sidebar-name");
      plain.append(label);
      head.replaceChildren(plain);
      return;
    }
    const name = element("button", "pico-sidebar-name");
    name.setAttribute("aria-haspopup", "menu");
    name.dataset["testid"] = "ui-desktop/sidebar-name";
    name.addEventListener("click", () => menu(name));
    name.append(label, icon("chevron-down"));
    head.replaceChildren(name);
  };
  naming.set(sidebar, (next, holdsMenu) => {
    if (next === hasMenu) return false;
    const name = head.querySelector("button");
    const lost = name !== null && (name === document.activeElement || holdsMenu(name));
    hasMenu = next;
    draw();
    return lost;
  });
  draw();
  sidebar.append(head, content);
  const update = ({ params }: { readonly params: unknown }) => {
    Option.map(decodeTab(params), show);
  };
  return {
    element: sidebar,
    init: ({ api, params }) => {
      label.textContent = api.title ?? "";
      api.onDidTitleChange((changed) => {
        label.textContent = changed.title ?? "";
      });
      update({ params });
    },
    update,
  };
};
