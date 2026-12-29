import type * as Electron from "electron";

const closeAccelerator = "CmdOrCtrl+Shift+W";

// The items of a menu as a template for Electron.Menu.buildFromTemplate, each with its role and
// submenu. The item with the role close is the only one that differs: it has no role, sits on
// closeAccelerator and calls close, since the role's own action closes only a window that has the focus.
export const templateOf = (
  menu: Electron.Menu,
  close: () => void,
): Array<Electron.MenuItemConstructorOptions> =>
  menu.items.map((item) =>
    item.role === "close"
      ? { label: item.label, accelerator: closeAccelerator, click: close }
      : {
          ...(item.role == null ? { type: item.type, label: item.label } : { role: item.role }),
          ...(item.submenu == null ? {} : { submenu: templateOf(item.submenu, close) }),
        },
  );
