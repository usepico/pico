import type * as Electron from "electron";
import { type Home, launchOf } from "@usepico/ui-page/home";
import { chooseFolderChannel, closeWindowChannel, openFileChannel } from "../bridge.ts";
import { pageUrl, scheme } from "../launch.ts";
import { folderDialog, type ShowFolderDialog } from "./folder-dialog.ts";
import { openFile } from "./open-file.ts";
import { indexOf, openPage, respond } from "./routes.ts";
import { mayOpenSocket, partitionOf, reachesPico, serverPort } from "./socket-rule.ts";

export interface ViewSession {
  readonly setPermissionRequestHandler: (
    handler: (
      contents: unknown,
      permission: string,
      callback: (granted: boolean) => void,
      details: { readonly isMainFrame: boolean },
    ) => void,
  ) => void;
  readonly protocol: {
    readonly handle: (scheme: string, handler: (request: Request) => Promise<Response>) => void;
  };
  readonly webRequest: {
    readonly onBeforeRequest: (
      filter: { readonly urls: Array<string> },
      listener: (
        details: {
          readonly url: string;
          readonly frame?: { readonly origin: string } | null | undefined;
        },
        callback: (response: { readonly cancel: boolean }) => void,
      ) => void,
    ) => void;
  };
}

// What Electron says of a key: `code` is the physical key, as a layout does not change it.
export interface KeyInput {
  readonly type: string;
  readonly code: string;
  readonly control: boolean;
  readonly alt: boolean;
  readonly shift: boolean;
  readonly meta: boolean;
  readonly isAutoRepeat: boolean;
}

export interface ViewContents {
  readonly on: {
    (
      event: "will-navigate",
      listener: (event: { readonly url: string; readonly preventDefault: () => void }) => void,
    ): void;
    (event: "will-prevent-unload", listener: () => void): void;
    (event: "render-process-gone", listener: () => void): void;
    (event: "zoom-changed", listener: () => void): void;
    (
      event: "before-input-event",
      listener: (event: { readonly preventDefault: () => void }, input: KeyInput) => void,
    ): void;
  };
  readonly once: (event: "ready-to-show" | "destroyed", listener: () => void) => void;
  readonly isDestroyed: () => boolean;
  readonly setWindowOpenHandler: (
    handler: (details: { readonly url: string }) => { readonly action: "deny" },
  ) => void;
  readonly executeJavaScript: (code: string) => Promise<unknown>;
  readonly mainFrame: unknown;
  readonly session: ViewSession;
  readonly getZoomLevel: () => number;
  readonly setZoomLevel: (level: number) => void;
  readonly reload: () => void;
  readonly reloadIgnoringCache: () => void;
  readonly toggleDevTools: () => void;
  readonly send: (channel: string, ...args: ReadonlyArray<unknown>) => void;
  readonly getZoomFactor: () => number;
  readonly setZoomFactor: (factor: number) => void;
  readonly ipc: {
    // A page asks and waits for the answer, which is set as returnValue, also later than the listener returns.
    readonly on: (
      channel: string,
      listener: (
        event: { readonly senderFrame: unknown; returnValue: unknown },
        ...args: ReadonlyArray<unknown>
      ) => void,
    ) => void;
    readonly handle: (
      channel: string,
      listener: (
        event: { readonly senderFrame: unknown },
        ...args: ReadonlyArray<unknown>
      ) => Promise<unknown>,
    ) => void;
  };
  readonly loadURL: (url: string) => Promise<void>;
  readonly focus: () => void;
  readonly isDevToolsFocused: () => boolean;
  readonly close: (options: { readonly waitForBeforeUnload: boolean }) => void;
}

export interface HomeView {
  readonly webContents: ViewContents;
  readonly setBounds: (bounds: Electron.Rectangle) => void;
  readonly setVisible: (visible: boolean) => void;
}

export interface HostWindow<V> {
  readonly contentView: {
    readonly addChildView: (view: V, index?: number) => void;
    readonly removeChildView: (view: V) => void;
    readonly on: (event: "bounds-changed", listener: () => void) => unknown;
  };
  readonly getContentSize: () => Array<number>;
  readonly on: {
    (event: "close", listener: (event: { readonly preventDefault: () => void }) => void): unknown;
    (event: "focus", listener: () => void): unknown;
  };
  readonly show: () => void;
  readonly focus: () => void;
  readonly isMinimized: () => boolean;
  readonly restore: () => void;
  readonly close: () => void;
}

export interface HomeViewParts<W, V extends HomeView> {
  // The view of the app's own page, see-through and in a partition that no host's page shares.
  readonly openLayerView: (options: { readonly preload: string }) => V;
  readonly openView: (options: { readonly partition: string; readonly preload: string }) => V;
  readonly openExternal: (url: string) => Promise<void>;
  readonly openPath: (path: string) => Promise<string>;
  readonly showItemInFolder: (path: string) => void;
  readonly showOpenDialog: (
    window: W,
    options: Parameters<ShowFolderDialog>[0],
  ) => ReturnType<ShowFolderDialog>;
}

const external = new Set(["http:", "https:", "mailto:"]);

const openOutside =
  (openExternal: (url: string) => Promise<void>) =>
  ({ url }: { readonly url: string }) => {
    const parsed = URL.parse(url);
    if (parsed !== null && external.has(parsed.protocol))
      openExternal(parsed.href).catch((error: unknown) =>
        console.error(`could not open '${parsed.href}': ${String(error)}`),
      );
    return { action: "deny" } as const;
  };

export interface HomeViewInput<W> {
  readonly window: W;
  readonly home: Home;
  readonly preload: string;
  readonly platform: NodeJS.Platform;
  // Whether the page has window code other than the one that runs, so the app has to start again. The answer
  // to the page's own request then carries no content.
  readonly startsAgain: (code: string | undefined) => boolean;
  readonly relaunch: () => void;
  // The page opens a WebSocket to its own pico/server, which it does each time it connects.
  readonly reached: () => void;
  // Whether a view of this home was opened before in this run. Its session, which belongs to the partition and not to the
  // view, then has the handlers and rules already, and Electron refuses a second handler for the scheme.
  readonly reopened: boolean;
}

// Everything bound to one pico: its partition with the scheme handler, the permission and socket rules and
// the bridge handlers, and a view that the caller places in the window. It reads no state outside its
// arguments, so a second home is a second call.
export const openHomeView = <W extends HostWindow<V>, V extends HomeView>(
  parts: HomeViewParts<W, V>,
  { window, home, preload, platform, startsAgain, relaunch, reached, reopened }: HomeViewInput<W>,
) => {
  const launch = launchOf(home);
  const url = pageUrl(launch);
  const view = parts.openView({ partition: partitionOf(launch), preload });
  const { webContents } = view;
  const { session } = webContents;
  if (!reopened) {
    session.protocol.handle(scheme, async (request) => {
      const { pathname } = new URL(request.url);
      if (pathname !== "/" && pathname !== "/index.html") return respond(request, home);
      const open = await openPage(home);
      if (open._tag === "Page" && startsAgain(open.code)) {
        relaunch();
        // No content leaves the view on its page, which then writes its drafts at the quit.
        return new Response(null, { status: 204 });
      }
      return indexOf(open);
    });
    // Electron grants every permission a handler does not refuse, and a page that runs in a frame may ask.
    session.setPermissionRequestHandler((_contents, _permission, answer, { isMainFrame }) =>
      answer(isMainFrame),
    );
    session.webRequest.onBeforeRequest({ urls: ["ws://*/*", "wss://*/*"] }, (details, callback) => {
      let origin: string | undefined;
      try {
        origin = details.frame?.origin;
      } catch {
        origin = undefined;
      }
      void serverPort(launch).then((port) => {
        callback({ cancel: !mayOpenSocket(details.url, origin, port) });
        if (reachesPico(details.url, origin, port)) reached();
      });
    });
  }
  // A page that opens itself again, as it does for a new page of pico's, navigates too.
  webContents.on("will-navigate", (event) => {
    if (event.url !== url) event.preventDefault();
  });
  webContents.setWindowOpenHandler(openOutside(parts.openExternal));
  const fromPage = (
    channel: string,
    what: string,
    act: (...args: ReadonlyArray<unknown>) => unknown,
  ) =>
    webContents.ipc.handle(channel, async ({ senderFrame }, ...args) => {
      if (senderFrame !== webContents.mainFrame)
        throw new Error(`only the page itself may ${what}`);
      return act(...args);
    });
  const chooseFolder = folderDialog((options) => parts.showOpenDialog(window, options));
  fromPage(chooseFolderChannel, "ask for a folder", () => chooseFolder());
  const open = openFile(
    { openPath: parts.openPath, showItemInFolder: parts.showItemInFolder },
    platform,
  );
  fromPage(openFileChannel, "open a file", (path) => open(path));
  fromPage(closeWindowChannel, "close the window", () => window.close());
  return { view, url, load: () => webContents.loadURL(url) };
};
