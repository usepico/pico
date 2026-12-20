import { app, BrowserWindow, protocol } from "electron";
import { launchFrom } from "./home.ts";
import { pageUrl, scheme } from "../launch.ts";
import { respond } from "./routes.ts";

// A standard, secure scheme gives the page an origin of its own, which OPFS and module workers need;
// file:// pages have none.
protocol.registerSchemesAsPrivileged([
  { scheme, privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

const launch = launchFrom(process.argv, process.env);
// An accessory app shows no Dock icon and never takes focus, so a test can run it unseen.
const background = app.commandLine.hasSwitch("background");
if (background && process.platform === "darwin") app.setActivationPolicy("accessory");

app.on("window-all-closed", () => app.quit());

// Electron emits ready only after the main module has finished evaluating, so awaiting it at the
// top level would never return.
void app.whenReady().then(() => {
  protocol.handle(scheme, (request) => respond(request, { pageDir: import.meta.dirname, launch }));
  const window = new BrowserWindow({
    show: !background,
    width: 720,
    height: 480,
    title: "pico",
    // Electron's spellchecker downloads its dictionaries from Google on Windows and Linux.
    webPreferences: {
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });
  window.webContents.on("will-navigate", (event) => event.preventDefault());
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  return window.loadURL(pageUrl(launch));
});
