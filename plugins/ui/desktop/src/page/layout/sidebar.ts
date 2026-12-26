import type { IContentRenderer, IDockviewPanel, SerializedDockview } from "dockview";
import * as Option from "effect/Option";
import { element } from "@usepico/ui-page/element";
import { decodeTab, type Tab } from "@usepico/ui-page/tab";
import type { Space } from "./space.ts";

// A Space's sidebar is dockview's left edge group, which keeps its width in pixels. It holds one
// dockview panel, whose params are the tab the sidebar shows.
const edge = "left";
const groupId = "sidebar";

export const sidebarComponent = "sidebar";

export const sidebarOf = ({ api }: Space): IDockviewPanel | undefined =>
  api.groups.find((group) => group.id === groupId)?.activePanel;

export const addSidebar = ({ api }: Space, id: string, tab: Tab, title: string) => {
  api.addEdgeGroup(edge, { id: groupId, initialSize: 264, minimumSize: 220, maximumSize: 420 });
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
  if (content === undefined) return false;
  const focused = content.contains(document.activeElement);
  content.hidden = !shown;
  space.api.setEdgeGroupVisible(edge, shown);
  return focused && !shown;
};

export const hidSidebar = (dock: SerializedDockview) => dock.edgeGroups?.[edge]?.visible === false;

// The layout to save, with the sidebar as the user left it even while no plugin offers one.
export const savedDock = ({ api, sidebarHidden }: Space): SerializedDockview => {
  const dock = api.toJSON();
  const sidebar = dock.edgeGroups?.[edge];
  return sidebar === undefined
    ? dock
    : { ...dock, edgeGroups: { [edge]: { ...sidebar, visible: !sidebarHidden } } };
};

// The title of its dockview panel, a button that calls menu, above its content.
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
  const name = element("button", "pico-sidebar-name");
  name.setAttribute("aria-haspopup", "menu");
  name.addEventListener("click", () => menu(name));
  sidebar.append(name, content);
  const update = ({ params }: { readonly params: unknown }) => {
    Option.map(decodeTab(params), show);
  };
  return {
    element: sidebar,
    init: ({ api, params, title }) => {
      name.textContent = title;
      api.onDidTitleChange((changed) => {
        name.textContent = changed.title;
      });
      update({ params });
    },
    update,
  };
};
