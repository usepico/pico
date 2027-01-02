import type * as Electron from "electron";

const closeAccelerator = "CmdOrCtrl+Shift+W";

// What an item with no role does and how it looks: its click, which Electron's default menu uses for Learn
// More and the like, and the options it sets.
const ownOptions = (
  item: Electron.MenuItem,
  contents: () => Electron.WebContents | undefined,
): Electron.MenuItemConstructorOptions => ({
  type: item.type,
  label: item.label,
  ...(item.type === "separator" || item.type === "submenu"
    ? {}
    : {
        click: (_item: Electron.MenuItem, window: Electron.BaseWindow | undefined, event) =>
          item.click(event, window, contents()),
      }),
  ...(item.accelerator == null ? {} : { accelerator: item.accelerator }),
  ...(item.enabled === false ? { enabled: false } : {}),
  ...(item.visible === false ? { visible: false } : {}),
  ...(item.type === "checkbox" || item.type === "radio" ? { checked: item.checked } : {}),
  ...(item.sublabel ? { sublabel: item.sublabel } : {}),
  ...(item.toolTip ? { toolTip: item.toolTip } : {}),
});

// What the menu's zoom, reload and developer tools items do to the page on screen. Their roles act on the page that
// has the focus, which is the app's own page while its menu of hosts is open.
export type PageRole =
  | "zoomin"
  | "zoomout"
  | "resetzoom"
  | "reload"
  | "forcereload"
  | "toggledevtools";

const pageRoles: ReadonlySet<string | undefined> = new Set<PageRole>([
  "zoomin",
  "zoomout",
  "resetzoom",
  "reload",
  "forcereload",
  "toggledevtools",
]);

// The items of a menu as a template for Electron.Menu.buildFromTemplate, each with its role and
// submenu. The item with the role close is the only one that differs: it has no role, sits on
// closeAccelerator and calls close, since the role's own action closes only a window that has the focus.
export const templateOf = (
  menu: Electron.Menu,
  close: () => void,
  contents: () => Electron.WebContents | undefined,
  page: (role: PageRole) => void,
): Array<Electron.MenuItemConstructorOptions> =>
  menu.items.map((item) =>
    item.role === "close"
      ? { label: item.label, accelerator: closeAccelerator, click: close }
      : pageRoles.has(item.role)
        ? {
            label: item.label,
            ...(item.accelerator == null ? {} : { accelerator: item.accelerator }),
            click: () => page(item.role as PageRole),
          }
        : {
            ...(item.role == null ? ownOptions(item, contents) : { role: item.role }),
            ...(item.submenu == null
              ? {}
              : { submenu: templateOf(item.submenu, close, contents, page) }),
          },
  );
