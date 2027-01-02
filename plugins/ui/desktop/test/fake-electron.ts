// @effect-diagnostics nodeBuiltinImport:off
import { afterAll } from "@effect/vitest";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type * as Electron from "electron";
import type { start } from "@usepico/ui-desktop/main";

type Parts = Parameters<typeof start>[0];

// The folder of the window code that runs, and the user data folder of the app.
export const appDir = mkdtempSync(join(realpathSync(tmpdir()), "start-app-"));
writeFileSync(join(appDir, "main.js"), "// the window code");
writeFileSync(join(appDir, "preload.cjs"), "// the preload script");
const userData = mkdtempSync(join(realpathSync(tmpdir()), "start-data-"));
afterAll(() => {
  rmSync(appDir, { recursive: true, force: true });
  rmSync(userData, { recursive: true, force: true });
});

// Electron's app, protocol and BrowserWindow as far as the main process uses them, recording what
// the app was told in order, with "ready" where whenReady resolved, and each window's options.
// The shape of Electron's default menu on a Mac that matters here: a role with a submenu, plain roles, a
// separator and a submenu without a role.
// Electron reports roles in lower case, and null for an item with none, as MenuItem's type does not say.
export const item = (init: object) => init as Electron.MenuItem;
const defaultMenu = {
  items: [
    item({
      role: "filemenu",
      type: "submenu",
      label: "File",
      submenu: {
        items: [item({ role: "close", type: "normal", label: "Close Window" })],
      } as Electron.Menu,
    }),
    item({
      role: "editmenu",
      type: "submenu",
      label: "Edit",
      submenu: {
        items: [
          item({ role: "copy", type: "normal", label: "Copy" }),
          item({ role: null, type: "separator", label: "" }),
          item({
            role: null,
            type: "submenu",
            label: "Speech",
            submenu: {
              items: [item({ role: "startspeaking", type: "normal", label: "Start" })],
            } as Electron.Menu,
          }),
        ],
      } as Electron.Menu,
    }),
  ],
} as Electron.Menu;

export const fakeElectron = (
  switches: ReadonlyArray<string>,
  menu: Electron.Menu = defaultMenu,
) => {
  const events: Array<string> = [];
  const windows: Array<Electron.BrowserWindowConstructorOptions> = [];
  const opened: Array<string> = [];
  const openHandlers: Array<(details: { readonly url: string }) => { readonly action: "deny" }> =
    [];
  const asks: Array<(event: { readonly senderFrame: unknown }) => Promise<unknown>> = [];
  const closeAsks: Array<(event: { readonly senderFrame: unknown }) => Promise<unknown>> = [];
  const openAsks: Array<
    (event: { readonly senderFrame: unknown }, path: unknown) => Promise<unknown>
  > = [];
  const openedPaths: Array<string> = [];
  const shownPaths: Array<string> = [];
  const closes: Array<string> = [];
  const installed: Array<ReadonlyArray<Electron.MenuItemConstructorOptions>> = [];
  const dialogs: Array<{ window: unknown; options: Electron.OpenDialogOptions }> = [];
  const made: Array<unknown> = [];
  const dialogsLeft: Array<Promise<{ canceled: boolean; filePaths: Array<string> }>> = [];
  const navigations: Array<
    (event: { readonly url: string; readonly preventDefault: () => void }) => void
  > = [];
  const loaded: Array<string> = [];
  const viewListeners: Array<[string, () => void]> = [];
  // What a page does when it is asked to close: be gone, or cancel the close from a beforeunload handler.
  const page = {
    answer: "destroyed" as "destroyed" | "will-prevent-unload",
    destroyed: false,
    // The page closes itself, as window.close() in it does.
    destroy: () => {
      page.destroyed = true;
      viewListeners.forEach(([event, listener]) => event === "destroyed" && listener());
    },
  };
  const permissionHandlers: Array<
    Parameters<
      ReturnType<Parts["openView"]>["webContents"]["session"]["setPermissionRequestHandler"]
    >[0]
  > = [];
  const mainFrame = {};
  const registered: Array<unknown> = [];
  // What loading the window's page ends with.
  const load = { next: (): Promise<void> => Promise.resolve() };
  const handlers: Array<(request: Request) => Response | Promise<Response>> = [];
  const views: Array<unknown> = [];
  const content = { size: [1024, 680] };
  const windowListeners: Array<[string, (event: { readonly preventDefault: () => void }) => void]> =
    [];
  const partitions: Array<{ readonly partition: string; readonly preload: string }> = [];
  const bounds_: Array<Electron.Rectangle> = [];
  const socketListeners: Array<
    (
      details: { readonly url: string; readonly frame?: { readonly origin: string } | null },
      callback: (response: { readonly cancel: boolean }) => void,
    ) => void
  > = [];
  const parts: Parts = {
    app: {
      commandLine: { hasSwitch: (name) => switches.includes(name) },
      setActivationPolicy: (policy) => void events.push(`policy ${policy}`),
      whenReady: () => Promise.resolve().then(() => void events.push("ready")),
      on: () => {},
      getPath: () => userData,
      relaunch: () => void events.push("relaunch"),
      quit: () => void events.push("quit"),
    },
    protocol: {
      registerSchemesAsPrivileged: (schemes) => void registered.push(schemes),
    },
    menu: {
      current: () => menu,
      install: (template) => void installed.push(template),
    },
    focusedContents: () => "contents" as unknown as Electron.WebContents,
    openExternal: (url) => Promise.resolve(void opened.push(url)),
    openPath: (path) => Promise.resolve(void openedPaths.push(path)).then(() => ""),
    showItemInFolder: (path) => void shownPaths.push(path),
    openWindow: (options) => {
      windows.push(options);
      const window = {
        contentView: {
          addChildView: (view) => void views.push(view),
          on: (event: string, listener: () => void) => void windowListeners.push([event, listener]),
        },
        getContentSize: () => content.size,
        on: (event: string, listener: (event: { readonly preventDefault: () => void }) => void) =>
          void windowListeners.push([event, listener]),
        show: () => void events.push("show"),
        close: () => void closes.push("close"),
      } satisfies ReturnType<Parts["openWindow"]>;
      made.push(window);
      return window;
    },
    openView: (options) => {
      partitions.push(options);
      const view = {
        setBounds: (bounds) => void bounds_.push(bounds),
        webContents: {
          on: ((event: string, listener: () => void) =>
            event === "will-prevent-unload"
              ? void viewListeners.push([event, listener])
              : void navigations.push(listener as never)) as ReturnType<
            Parts["openView"]
          >["webContents"]["on"],
          isDestroyed: () => page.destroyed,
          once: (event, listener) => void viewListeners.push([event, listener]),
          setWindowOpenHandler: (handler) => void openHandlers.push(handler),
          executeJavaScript: () => Promise.resolve(void events.push("write page")),
          mainFrame,
          session: {
            setPermissionRequestHandler: (handler) => void permissionHandlers.push(handler),
            protocol: { handle: (_scheme, handler) => void handlers.push(handler) },
            webRequest: {
              onBeforeRequest: (_filter, listener) => void socketListeners.push(listener),
            },
          },
          ipc: {
            handle: (channel, ask) => {
              if (channel === "pico:choose-folder") asks.push(ask);
              if (channel === "pico:close-window") closeAsks.push(ask);
              if (channel === "pico:open-file") openAsks.push(ask);
            },
          },
          loadURL: (url) => {
            loaded.push(url);
            return load.next();
          },
          focus: () => void events.push("focus view"),
          isDevToolsFocused: () => false,
          close: ({ waitForBeforeUnload }) => {
            events.push(waitForBeforeUnload ? "close view after beforeunload" : "close view");
            if (page.answer === "destroyed") page.destroy();
            else viewListeners.forEach(([event, listener]) => event === page.answer && listener());
          },
        },
      } satisfies ReturnType<Parts["openView"]>;
      return view;
    },
    showOpenDialog: (window, options) => {
      dialogs.push({ window, options });
      return dialogsLeft.shift() ?? Promise.reject(new Error("no GTK portal"));
    },
  };
  return {
    parts,
    registered,
    load,
    // Asks the app's scheme for a path, as the window does.
    fetch: (path: string) => handlers[0]?.(new Request(`app://pico${path}`)),
    // Tells that the view's page has loaded.
    ready: () =>
      viewListeners.forEach(([event, listener]) => event === "ready-to-show" && listener()),
    page,
    views,
    partitions,
    bounds: bounds_,
    // What the window's content area measures from now on.
    content,
    // Emits an event of the window, as Electron does.
    emit: (event: string) => {
      let prevented = false;
      windowListeners.forEach(
        ([name, listener]) =>
          name === event && listener({ preventDefault: () => void (prevented = true) }),
      );
      return prevented;
    },
    // Asks to open a WebSocket as a frame with the given origin (none for a request with no frame) and answers
    // whether the app refused it.
    socket: (url: string, origin?: string) =>
      new Promise<boolean>((resolve) =>
        socketListeners[0]?.(
          { url, ...(origin === undefined ? {} : { frame: { origin } }) },
          ({ cancel }) => resolve(cancel),
        ),
      ),
    events,
    windows,
    opened,
    openHandlers,
    navigations,
    // Asks for a permission as the page itself or as a frame of it, and answers what was decided.
    permission: (isMainFrame: boolean) => {
      const answers: Array<boolean> = [];
      permissionHandlers[0]?.({}, "notifications", (granted) => answers.push(granted), {
        isMainFrame,
      });
      return answers;
    },
    loaded,
    made,
    dialogs,
    dialogsLeft,
    // Asks for a folder as the page itself does, or as another frame.
    ask: (senderFrame: unknown = mainFrame) => asks[0]?.({ senderFrame }),
    closes,
    installed,
    // Asks to close the window as the page itself does, or as another frame.
    // Asks to open a file as the page itself does, or as another frame.
    askOpen: (path: unknown, senderFrame: unknown = mainFrame) =>
      openAsks[0]?.({ senderFrame }, path),
    openedPaths,
    shownPaths,
    askClose: (senderFrame: unknown = mainFrame) => closeAsks[0]?.({ senderFrame }),
  };
};
