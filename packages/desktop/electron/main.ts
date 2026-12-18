// The Electron main process: Electron itself, handed to start, which holds everything it does.
import { app, BrowserWindow, ipcMain, Menu } from "electron";
import { start } from "../src/main.ts";

void start(
  {
    app,
    ipcMain,
    openWindow: (options) => new BrowserWindow(options),
    setApplicationMenu: (template) =>
      Menu.setApplicationMenu(Menu.buildFromTemplate([...template])),
  },
  { argv: process.argv, env: process.env, dir: import.meta.dirname, platform: process.platform },
);
