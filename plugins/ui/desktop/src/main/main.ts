import { app, BrowserWindow, protocol } from "electron";
import { start } from "./start.ts";

// Electron emits ready only after the main module has finished evaluating, so awaiting it at the
// top level would never return.
void start(
  { app, protocol, openWindow: (options) => new BrowserWindow(options) },
  { argv: process.argv, env: process.env, dir: import.meta.dirname, platform: process.platform },
);
