import * as Effect from "effect/Effect";
import type * as Electron from "electron";
import { layoutWritten, pageUrl, scheme } from "../launch.ts";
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
  readonly openExternal: (url: string) => Promise<void>;
  readonly openWindow: (options: Electron.BrowserWindowConstructorOptions) => AppWindow;
}

interface AppWindow {
  readonly webContents: {
    readonly on: (
      event: "will-navigate",
      listener: (event: { readonly preventDefault: () => void }) => void,
    ) => void;
    readonly setWindowOpenHandler: (
      handler: (details: { readonly url: string }) => { readonly action: "deny" },
    ) => void;
    readonly executeJavaScript: (code: string) => Promise<unknown>;
  };
  readonly on: (
    event: "close",
    listener: (event: { readonly preventDefault: () => void }) => void,
  ) => void;
  readonly close: () => void;
  readonly loadURL: (url: string) => Promise<void>;
}

export interface Process {
  readonly argv: ReadonlyArray<string>;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly dir: string;
  readonly platform: NodeJS.Platform;
}

// A quit closes each window first, and a window that cancels its close cancels the quit; the last
// window to close quits the app through window-all-closed.
const closeOnceLayoutWritten = (window: AppWindow) => {
  let closing: "no" | "waiting" | "now" = "no";
  window.on("close", (event) => {
    if (closing === "now") return;
    event.preventDefault();
    if (closing === "waiting") return;
    closing = "waiting";
    Effect.tryPromise(() =>
      window.webContents.executeJavaScript(`globalThis.${layoutWritten}?.()`),
    ).pipe(
      Effect.timeout("3 seconds"),
      Effect.ignore(),
      Effect.andThen(
        Effect.sync(() => {
          closing = "now";
          window.close();
        }),
      ),
      Effect.runFork,
    );
  });
};

const external = new Set(["http:", "https:", "mailto:"]);

// The window never opens a window of its own: a web or mail URL opens in the system's app for it,
// and any other URL nowhere.
const openOutside =
  (openExternal: ElectronParts["openExternal"]) =>
  ({ url }: { readonly url: string }) => {
    const parsed = URL.parse(url);
    if (parsed !== null && external.has(parsed.protocol))
      openExternal(parsed.href).catch((error: unknown) =>
        console.error(`could not open '${parsed.href}': ${String(error)}`),
      );
    return { action: "deny" } as const;
  };

export const start = (
  { app, protocol, openExternal, openWindow }: ElectronParts,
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
    window.webContents.setWindowOpenHandler(openOutside(openExternal));
    closeOnceLayoutWritten(window);
    return window.loadURL(pageUrl(launch));
  });
};
