import type * as Electron from "electron";

// The page binds ⌘W, ⌘T, ⌘K, ⌃Tab, ⌃⇧Tab and ⌥1 to ⌥9 for its tabs, and a menu accelerator takes
// a key before the page sees it, so Close Window moves to ⇧⌘W, as in VS Code and Chrome.
export const menuTemplate = (
  platform: NodeJS.Platform,
): ReadonlyArray<Electron.MenuItemConstructorOptions> => [
  ...(platform === "darwin"
    ? [
        {
          label: "pico",
          submenu: [
            { role: "about" },
            { type: "separator" },
            { role: "hide" },
            { role: "hideOthers" },
            { role: "unhide" },
            { type: "separator" },
            { role: "quit" },
          ],
        } satisfies Electron.MenuItemConstructorOptions,
      ]
    : [
        {
          label: "File",
          submenu: [{ role: "quit" }],
        } satisfies Electron.MenuItemConstructorOptions,
      ]),
  {
    label: "Edit",
    submenu: [
      { role: "undo" },
      { role: "redo" },
      { type: "separator" },
      { role: "cut" },
      { role: "copy" },
      { role: "paste" },
      { role: "selectAll" },
    ],
  },
  {
    label: "View",
    submenu: [{ role: "reload" }, { role: "toggleDevTools" }],
  },
  {
    label: "Window",
    submenu: [
      { role: "minimize" },
      { role: "zoom" },
      { type: "separator" },
      { role: "close", accelerator: "Shift+CommandOrControl+W" },
    ],
  },
];
