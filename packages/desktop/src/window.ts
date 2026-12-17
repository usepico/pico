import type * as Electron from "electron";

// Device code loads with new Function, which needs 'unsafe-eval'; the window reaches nothing but
// pico/server's websocket on this machine.
export const contentSecurityPolicy = [
  "default-src 'none'",
  "script-src 'self' 'unsafe-eval'",
  "style-src 'unsafe-inline'",
  "img-src data:",
  "connect-src ws://127.0.0.1:*",
].join("; ");

export const windowOptions = (
  preload: string,
  { show }: { readonly show: boolean },
): Electron.BrowserWindowConstructorOptions => ({
  show,
  width: 1000,
  height: 700,
  title: "pico",
  // Electron's spellchecker downloads its dictionaries from Google on Windows and Linux.
  webPreferences: {
    preload,
    contextIsolation: true,
    sandbox: true,
    nodeIntegration: false,
    spellcheck: false,
  },
});
