import type * as Electron from "electron";
import { pageUrl, scheme } from "../launch.ts";
import { launchFrom } from "./home.ts";
import { respond } from "./routes.ts";

// The parts of Electron the main process uses, so a test can pass fakes.
export interface ElectronParts {
  readonly app: {
    readonly commandLine: { readonly hasSwitch: (name: string) => boolean };
    readonly setActivationPolicy: (policy: "accessory") => void;
    readonly whenReady: () => Promise<void>;
    readonly on: (event: "window-all-closed", listener: () => void) => void;
    readonly quit: () => void;
  };
  readonly protocol: Pick<Electron.Protocol, "registerSchemesAsPrivileged" | "handle">;
  readonly openWindow: (options: Electron.BrowserWindowConstructorOptions) => {
    readonly webContents: {
      readonly on: (
        event: "will-navigate",
        listener: (event: { readonly preventDefault: () => void }) => void,
      ) => void;
      readonly setWindowOpenHandler: (handler: () => { readonly action: "deny" }) => void;
    };
    readonly loadURL: (url: string) => Promise<void>;
  };
}

export interface Process {
  readonly argv: ReadonlyArray<string>;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly dir: string;
  readonly platform: NodeJS.Platform;
}

export const start = (
  { app, protocol, openWindow }: ElectronParts,
  { argv, env, dir, platform }: Process,
) => {
  // A standard, secure scheme gives the page an origin of its own, which OPFS and module workers
  // need; file:// pages have none.
  protocol.registerSchemesAsPrivileged([
    { scheme, privileges: { standard: true, secure: true, supportFetchAPI: true } },
  ]);
  const launch = launchFrom(argv, env, platform);
  // Set before ready: an accessory app shows no Dock icon and never takes the front, even at launch.
  const background = app.commandLine.hasSwitch("background");
  if (background && platform === "darwin") app.setActivationPolicy("accessory");
  app.on("window-all-closed", () => app.quit());
  return app.whenReady().then(() => {
    protocol.handle(scheme, (request) => respond(request, { pageDir: dir, launch }));
    const window = openWindow({
      show: !background,
      width: 1024,
      height: 680,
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
};
