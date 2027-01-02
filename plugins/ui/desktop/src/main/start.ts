import { join } from "node:path";
import * as Effect from "effect/Effect";
import type * as Electron from "electron";
import { homeFrom, launchOf } from "@usepico/ui-page/home";
import {
  chooseFolderChannel,
  closeWindowChannel,
  hasOverlayTitleBar,
  openFileChannel,
} from "../bridge.ts";
import { pageUrl, pageWritten, scheme, writeLimit } from "../launch.ts";
import { preloadFile } from "../window-files.ts";
import { folderDialog, type ShowFolderDialog } from "./folder-dialog.ts";
import { templateOf } from "./menu.ts";
import { openFile } from "./open-file.ts";
import { codeIn } from "./code.ts";
import { keptPreload } from "./kept-preload.ts";
import { desktopOf, indexOf, openPage, respond } from "./routes.ts";

// The parts of Electron the main process uses, so a test can pass fakes.
export interface ElectronParts<W extends AppWindow> {
  readonly app: {
    readonly commandLine: { readonly hasSwitch: (name: string) => boolean };
    readonly setActivationPolicy: (policy: "accessory") => void;
    readonly whenReady: () => Promise<void>;
    readonly on: (event: "window-all-closed", listener: () => void) => void;
    readonly getPath: (name: "userData") => string;
    readonly relaunch: () => void;
    readonly quit: () => void;
  };
  readonly protocol: Pick<Electron.Protocol, "registerSchemesAsPrivileged" | "handle">;
  readonly menu: {
    readonly current: () => Electron.Menu | null;
    readonly install: (template: Array<Electron.MenuItemConstructorOptions>) => void;
  };
  readonly openExternal: (url: string) => Promise<void>;
  readonly openPath: (path: string) => Promise<string>;
  readonly showItemInFolder: (path: string) => void;
  readonly openWindow: (options: Electron.BrowserWindowConstructorOptions) => W;
  readonly showOpenDialog: (
    window: W,
    options: Parameters<ShowFolderDialog>[0],
  ) => ReturnType<ShowFolderDialog>;
}

interface AppWindow {
  readonly webContents: {
    readonly on: (
      event: "will-navigate",
      listener: (event: { readonly url: string; readonly preventDefault: () => void }) => void,
    ) => void;
    readonly setWindowOpenHandler: (
      handler: (details: { readonly url: string }) => { readonly action: "deny" },
    ) => void;
    readonly executeJavaScript: (code: string) => Promise<unknown>;
    readonly mainFrame: unknown;
    readonly session: {
      readonly setPermissionRequestHandler: (
        handler: (
          contents: unknown,
          permission: string,
          callback: (granted: boolean) => void,
          details: { readonly isMainFrame: boolean },
        ) => void,
      ) => void;
    };
    readonly ipc: {
      readonly handle: (
        channel: string,
        listener: (
          event: { readonly senderFrame: unknown },
          ...args: ReadonlyArray<unknown>
        ) => Promise<unknown>,
      ) => void;
    };
  };
  readonly on: (
    event: "close",
    listener: (event: { readonly preventDefault: () => void }) => void,
  ) => void;
  readonly once: (event: "ready-to-show", listener: () => void) => void;
  readonly show: () => void;
  readonly close: () => void;
  readonly loadURL: (url: string) => Promise<void>;
}

export interface Process {
  readonly argv: ReadonlyArray<string>;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly dir: string;
  // The page whose window code did not load, when this is the app's copy.
  readonly failed?: string | undefined;
  readonly platform: NodeJS.Platform;
}

// A quit closes each window first, and a window that cancels its close cancels the quit; the last
// window to close quits the app through window-all-closed.
const closeOncePageWritten = (window: AppWindow) => {
  let closing: "no" | "waiting" | "now" = "no";
  window.on("close", (event) => {
    if (closing === "now") return;
    event.preventDefault();
    if (closing === "waiting") return;
    closing = "waiting";
    Effect.tryPromise(() =>
      window.webContents.executeJavaScript(`globalThis.${pageWritten}?.()`),
    ).pipe(
      Effect.timeout(writeLimit),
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

const openOutside =
  (openExternal: ElectronParts<AppWindow>["openExternal"]) =>
  ({ url }: { readonly url: string }) => {
    const parsed = URL.parse(url);
    if (parsed !== null && external.has(parsed.protocol))
      openExternal(parsed.href).catch((error: unknown) =>
        console.error(`could not open '${parsed.href}': ${String(error)}`),
      );
    return { action: "deny" } as const;
  };

export const start = <W extends AppWindow>(
  {
    app,
    protocol,
    menu,
    openExternal,
    openPath,
    showItemInFolder,
    openWindow,
    showOpenDialog,
  }: ElectronParts<W>,
  { argv, env, dir, failed, platform }: Process,
) => {
  // Before anything is registered with Electron, so that window code whose files cannot be read throws in
  // the loader's call and the loader runs its copy, which registers it instead.
  const own = codeIn(dir);
  const preload = keptPreload(join(dir, preloadFile), join(app.getPath("userData"), "preload"));
  if (own === undefined) throw new Error(`the window code in ${dir} cannot be read`);
  // A standard, secure scheme gives the page an origin of its own, which OPFS and module workers
  // need; file:// pages have none.
  protocol.registerSchemesAsPrivileged([
    { scheme, privileges: { standard: true, secure: true, supportFetchAPI: true } },
  ]);
  const home = homeFrom(argv, env, platform);
  const url = pageUrl(launchOf(home));
  // Set before ready: an accessory app shows no Dock icon and never takes the front, even at launch.
  const background = app.commandLine.hasSwitch("background");
  if (background && platform === "darwin") app.setActivationPolicy("accessory");
  app.on("window-all-closed", () => app.quit());
  // The page that did not load here is not tried again while its code stays what it was, or the app would
  // start over and over.
  const failedCode =
    failed === undefined || home._tag !== "Home" ? undefined : codeIn(desktopOf(home.dir, failed));
  let relaunching = false;
  return app.whenReady().then(() => {
    // A page with other window code than this runs has the app start again, as the window code cannot
    // replace itself.
    protocol.handle(scheme, async (request) => {
      const { pathname } = new URL(request.url);
      if (pathname !== "/" && pathname !== "/index.html") return respond(request, home);
      const open = await openPage(home);
      if (
        open._tag === "Page" &&
        open.code !== undefined &&
        open.code !== own &&
        open.code !== failedCode
      ) {
        if (!relaunching) {
          relaunching = true;
          app.relaunch();
          app.quit();
        }
        // No content leaves the window on its page, which then writes its drafts at the quit.
        return new Response(null, { status: 204 });
      }
      return indexOf(open);
    });
    const window = openWindow({
      show: false,
      width: 1024,
      height: 680,
      title: "pico",
      name: "main",
      windowStatePersistence: true,
      ...(hasOverlayTitleBar(platform)
        ? { titleBarStyle: "hidden", titleBarOverlay: true, trafficLightPosition: { x: 16, y: 14 } }
        : {}),
      // Electron's spellchecker downloads its dictionaries from Google on Windows and Linux.
      webPreferences: {
        preload,
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        spellcheck: false,
      },
    });
    // Shown once the page has painted, so no frame of the window's own white comes first.
    if (!background) window.once("ready-to-show", () => window.show());
    // A page that opens itself again, as it does for a new page of pico's, navigates too.
    window.webContents.on("will-navigate", (event) => {
      if (event.url !== url) event.preventDefault();
    });
    window.webContents.setWindowOpenHandler(openOutside(openExternal));
    // Electron grants every permission a handler does not refuse, and a page that runs in a frame may ask.
    window.webContents.session.setPermissionRequestHandler(
      (_contents, _permission, answer, { isMainFrame }) => answer(isMainFrame),
    );
    const chooseFolder = folderDialog((options) => showOpenDialog(window, options));
    window.webContents.ipc.handle(chooseFolderChannel, async ({ senderFrame }) => {
      if (senderFrame !== window.webContents.mainFrame)
        throw new Error("only the page itself may ask for a folder");
      return chooseFolder();
    });
    const open = openFile({ openPath, showItemInFolder }, platform);
    window.webContents.ipc.handle(openFileChannel, async ({ senderFrame }, path) => {
      if (senderFrame !== window.webContents.mainFrame)
        throw new Error("only the page itself may open a file");
      return open(path);
    });
    // Electron's default menu holds Close Window on Command+W, which would close the window past a dialog
    // or with pico/keys-ui off. Its close item moves to Shift+Command+W and still closes the window.
    const base = menu.current();
    if (base !== null) menu.install(templateOf(base, () => window.close()));
    window.webContents.ipc.handle(closeWindowChannel, async ({ senderFrame }) => {
      if (senderFrame !== window.webContents.mainFrame)
        throw new Error("only the page itself may close the window");
      window.close();
    });
    closeOncePageWritten(window);
    // A first load answered with no content is the app starting again, not a failure.
    return window.loadURL(url).catch((error: unknown) => {
      if (!relaunching) throw error;
    });
  });
};
