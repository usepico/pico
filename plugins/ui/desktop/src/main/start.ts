import { join } from "node:path";
import * as Effect from "effect/Effect";
import type * as Electron from "electron";
import { homeFrom } from "@usepico/ui-page/home";
import { hasOverlayTitleBar } from "../bridge.ts";
import { pageWritten, scheme, writeLimit } from "../launch.ts";
import { preloadFile } from "../window-files.ts";
import { templateOf } from "./menu.ts";
import { codeIn } from "./code.ts";
import { keptPreload } from "./kept-preload.ts";
import {
  type HomeView,
  type HomeViewParts,
  type HostWindow,
  openHomeView,
  type ViewContents,
} from "./home-view.ts";
import { desktopOf } from "./routes.ts";

// The parts of Electron the main process uses, so a test can pass fakes.
export interface ElectronParts<W extends HostWindow<V>, V extends HomeView> extends HomeViewParts<
  W,
  V
> {
  readonly app: {
    readonly commandLine: { readonly hasSwitch: (name: string) => boolean };
    readonly setActivationPolicy: (policy: "accessory") => void;
    readonly whenReady: () => Promise<void>;
    readonly on: (event: "window-all-closed", listener: () => void) => void;
    readonly getPath: (name: "userData") => string;
    readonly relaunch: () => void;
    readonly quit: () => void;
  };
  readonly protocol: Pick<Electron.Protocol, "registerSchemesAsPrivileged">;
  readonly menu: {
    readonly current: () => Electron.Menu | null;
    readonly install: (template: Array<Electron.MenuItemConstructorOptions>) => void;
  };
  readonly openWindow: (options: Electron.BaseWindowConstructorOptions) => W;
  readonly focusedContents: () => Electron.WebContents | undefined;
}

export interface Process {
  readonly argv: ReadonlyArray<string>;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly dir: string;
  // The page whose window code did not load, when this is the app's copy.
  readonly failed?: string | undefined;
  readonly platform: NodeJS.Platform;
}

// Closes the page as a window of its own would: its beforeunload, pagehide and unload handlers run, and a
// handler that cancels keeps the view open. Resolves to whether the page is gone.
const closePage = (view: ViewContents) =>
  Effect.promise(
    () =>
      new Promise<boolean>((resolve) => {
        view.once("destroyed", () => resolve(true));
        view.once("will-prevent-unload", () => resolve(false));
        view.close({ waitForBeforeUnload: true });
      }),
  );

// A quit closes each window first, and a window that cancels its close cancels the quit; the last
// window to close quits the app through window-all-closed. The window closes once its pages, written
// and then closed, are gone: a BaseWindow does not close its pages first, as a BrowserWindow does.
const closeOncePageWritten = <V>(window: HostWindow<V>, views: ReadonlyArray<ViewContents>) => {
  let closing: "no" | "waiting" | "now" = "no";
  window.on("close", (event) => {
    if (closing === "now") return;
    event.preventDefault();
    if (closing === "waiting") return;
    closing = "waiting";
    Effect.forEach(
      views,
      (view) =>
        Effect.tryPromise(() => view.executeJavaScript(`globalThis.${pageWritten}?.()`)).pipe(
          Effect.timeout(writeLimit),
          Effect.ignore(),
        ),
      { concurrency: "unbounded" },
    ).pipe(
      Effect.andThen(Effect.forEach(views, closePage, { concurrency: "unbounded" })),
      Effect.andThen((gone) =>
        Effect.sync(() => {
          if (gone.every(Boolean)) {
            closing = "now";
            window.close();
          } else closing = "no";
        }),
      ),
      Effect.runFork,
    );
  });
};

export const start = <W extends HostWindow<V>, V extends HomeView>(
  parts: ElectronParts<W, V>,
  { argv, env, dir, failed, platform }: Process,
) => {
  const { app, protocol, menu, openWindow } = parts;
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
    });
    // A page with other window code than this runs has the app start again, as the window code cannot
    // replace itself.
    const { view, load } = openHomeView(parts, {
      window,
      home,
      preload,
      platform,
      startsAgain: (code) => code !== undefined && code !== own && code !== failedCode,
      relaunch: () => {
        if (relaunching) return;
        relaunching = true;
        app.relaunch();
        app.quit();
      },
    });
    // Shown once the page has painted, so no frame of the window's own white comes first.
    if (!background) view.webContents.once("ready-to-show", () => window.show());
    // Electron's default menu holds Close Window on Command+W, which would close the window past a dialog
    // or with pico/keys-ui off. Its close item moves to Shift+Command+W and still closes the window.
    const base = menu.current();
    if (base !== null) menu.install(templateOf(base, () => window.close(), parts.focusedContents));
    closeOncePageWritten(window, [view.webContents]);
    // A first load answered with no content is the app starting again, not a failure.
    return load().catch((error: unknown) => {
      if (!relaunching) throw error;
    });
  });
};
