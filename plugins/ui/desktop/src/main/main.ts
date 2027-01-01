import { app, BrowserWindow, dialog, Menu, protocol, shell } from "electron";
import type { WindowContext } from "../window-context.ts";
import { start } from "./start.ts";

// Electron emits ready only after the main module has finished evaluating, so the loader must not wait
// for what this returns.
export default ({ dir, failed }: WindowContext) =>
  start(
    {
      app,
      protocol,
      menu: {
        current: () => Menu.getApplicationMenu(),
        install: (template) => Menu.setApplicationMenu(Menu.buildFromTemplate(template)),
      },
      openExternal: (url) => shell.openExternal(url),
      openPath: (path) => shell.openPath(path),
      showItemInFolder: (path) => shell.showItemInFolder(path),
      openWindow: (options) => new BrowserWindow(options),
      showOpenDialog: (window, options) => dialog.showOpenDialog(window, options),
    },
    { argv: process.argv, env: process.env, dir, failed, platform: process.platform },
  );
