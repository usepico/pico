// @effect-diagnostics nodeBuiltinImport:off
import { afterAll, expect, vi } from "@effect/vitest";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type * as Electron from "electron";
import { layerPage } from "@usepico/ui-desktop/layer-html";
import type { start } from "@usepico/ui-desktop/main";

type Parts = Parameters<typeof start>[0];

// A page for the app's own page with no script, so that nothing runs.
export const blankLayer = layerPage({ script: "", font: "data:," });

// The folder of the window code that runs, and the user data folder of the app.
export const appDir = mkdtempSync(join(realpathSync(tmpdir()), "start-app-"));
writeFileSync(join(appDir, "main.js"), "// the window code");
writeFileSync(join(appDir, "preload.cjs"), "// the preload script");
writeFileSync(join(appDir, "layer-preload.cjs"), "// the layer preload script");
const userDataDirs: Array<string> = [];
afterAll(() => {
  rmSync(appDir, { recursive: true, force: true });
  for (const dir of userDataDirs) rmSync(dir, { recursive: true, force: true });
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

const freshUserData = () => {
  const dir = mkdtempSync(join(realpathSync(tmpdir()), "start-data-"));
  userDataDirs.push(dir);
  return dir;
};

export const fakeElectron = (
  switches: ReadonlyArray<string>,
  menu: Electron.Menu = defaultMenu,
  // The user data folder of the app, when a test starts it again on the same one.
  userData = freshUserData(),
) => {
  // What each app that asked for the lock of the user data folder said, and whether the lock is free.
  const lockRequests: Array<unknown> = [];
  const lock = { granted: true };
  const secondListeners: Array<
    (event: unknown, argv: Array<string>, cwd: string, data: unknown) => void
  > = [];
  const minimized = { is: false };
  // The app's own page, and what a host's page asked of the main process or was told.
  const layers: Array<{
    readonly handlers: Map<
      string,
      (
        event: { readonly senderFrame: unknown },
        ...args: ReadonlyArray<unknown>
      ) => Promise<unknown>
    >;
    readonly keys: Array<(event: { readonly preventDefault: () => void }, input: unknown) => void>;
    readonly sent: Array<{ readonly channel: string; readonly args: ReadonlyArray<unknown> }>;
    readonly bounds: Array<Electron.Rectangle>;
    readonly zooms: Array<number>;
  }> = [];
  const layerPreloads: Array<string> = [];
  const layerFrame = {};
  const hostChannels: Array<{
    readonly at: number;
    readonly channel: string;
    readonly listener: (
      event: { readonly senderFrame: unknown; returnValue: unknown },
      ...args: ReadonlyArray<unknown>
    ) => void;
  }> = [];
  const hostSent: Array<{
    readonly at: number;
    readonly channel: string;
    readonly args: ReadonlyArray<unknown>;
  }> = [];
  const zoom = { level: 0, factor: 1 };
  // The place each view was added at: none for one added on top.
  const additions: Array<number | undefined> = [];
  const handledPartitions = new Set<string>();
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
  // Each time a view was shown or hidden.
  const visibility: Array<string> = [];
  // Each view a page was opened in, in order.
  const pages: Array<{
    readonly listeners: Array<[string, () => void]>;
    readonly keys: Array<(event: { readonly preventDefault: () => void }, input: unknown) => void>;
    destroyed: boolean;
    visible: boolean;
    view?: unknown;
  }> = [];
  const destroy = (at: number) => {
    const own = pages[at];
    if (own === undefined) return;
    own.destroyed = true;
    own.listeners.forEach(([event, listener]) => event === "destroyed" && listener());
  };
  // What a page does when it is asked to close: be gone, or cancel the close from a beforeunload handler.
  const page = {
    answer: "destroyed" as "destroyed" | "will-prevent-unload",
    // A page that never answers the call that writes what it keeps.
    hangWrites: false,
    get destroyed() {
      return pages[0]?.destroyed ?? false;
    },
    // The first page closes itself, as window.close() in it does.
    destroy: () => destroy(0),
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
      on: (event: string, listener: unknown) => {
        if (event === "second-instance") secondListeners.push(listener as never);
      },
      requestSingleInstanceLock: (data) => {
        lockRequests.push(data);
        return lock.granted;
      },
      getPath: () => userData,
      relaunch: (options) => void events.push(`relaunch ${options.args.join(" ")}`.trim()),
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
          addChildView: (view, index) => {
            additions.push(index);
            if (index === undefined) views.push(view);
            else views.splice(index, 0, view);
          },
          removeChildView: (view) => void views.splice(views.indexOf(view), 1),
          on: (event: string, listener: () => void) => void windowListeners.push([event, listener]),
        },
        getContentSize: () => content.size,
        on: (event: string, listener: (event: { readonly preventDefault: () => void }) => void) =>
          void windowListeners.push([event, listener]),
        show: () => void events.push("show"),
        focus: () => void events.push("focus window"),
        isMinimized: () => minimized.is,
        restore: () => {
          minimized.is = false;
          events.push("restore window");
        },
        close: () => void closes.push("close"),
      } satisfies ReturnType<Parts["openWindow"]>;
      made.push(window);
      return window;
    },
    openView: (options) => {
      partitions.push(options);
      const own: (typeof pages)[number] = {
        listeners: [],
        keys: [],
        destroyed: false,
        visible: true,
      };
      pages.push(own);
      const at = pages.length - 1;
      const view = {
        setBounds: (bounds) => void bounds_.push(bounds),
        setVisible: (visible) => {
          own.visible = visible;
          visibility.push(`${visible ? "show" : "hide"} view ${at}`);
        },
        webContents: {
          on: ((event: string, listener: () => void) =>
            event === "will-prevent-unload" ||
            event === "render-process-gone" ||
            event === "zoom-changed"
              ? void own.listeners.push([event, listener])
              : event === "before-input-event"
                ? void own.keys.push(listener as never)
                : void navigations.push(listener as never)) as ReturnType<
            Parts["openView"]
          >["webContents"]["on"],
          isDestroyed: () => own.destroyed,
          once: (event, listener) => void own.listeners.push([event, listener]),
          setWindowOpenHandler: (handler) => void openHandlers.push(handler),
          executeJavaScript: () =>
            page.hangWrites
              ? new Promise(() => void events.push("write page"))
              : Promise.resolve(void events.push("write page")),
          mainFrame,
          session: {
            setPermissionRequestHandler: (handler) => void permissionHandlers.push(handler),
            protocol: {
              handle: (_scheme, handler) => {
                // As Electron, which refuses a second handler of a scheme in one session, and a partition is one session.
                if (handledPartitions.has(options.partition))
                  throw new Error("the scheme is already handled");
                handledPartitions.add(options.partition);
                handlers.push(handler);
              },
            },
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
            on: (channel, listener) => void hostChannels.push({ at, channel, listener }),
          },
          send: (channel, ...args) => void hostSent.push({ at, channel, args }),
          getZoomFactor: () => zoom.factor,
          setZoomFactor: () => {},
          getZoomLevel: () => zoom.level,
          setZoomLevel: (level) => {
            zoom.level = level;
            zoom.factor = 1.2 ** level;
            events.push(`zoom ${level}`);
          },
          reload: () => void events.push("reload"),
          reloadIgnoringCache: () => void events.push("reload ignoring cache"),
          toggleDevTools: () => void events.push("toggle developer tools"),
          loadURL: (url) => {
            loaded.push(url);
            return load.next();
          },
          focus: () => void events.push(at === 0 ? "focus view" : `focus view ${at}`),
          isDevToolsFocused: () => false,
          close: ({ waitForBeforeUnload }) => {
            events.push(waitForBeforeUnload ? "close view after beforeunload" : "close view");
            if (page.answer === "destroyed") destroy(at);
            else own.listeners.forEach(([event, listener]) => event === page.answer && listener());
          },
        },
      } satisfies ReturnType<Parts["openView"]>;
      return view;
    },
    openLayerView: ({ preload }) => {
      layerPreloads.push(preload);
      const layer = {
        handlers: new Map<
          string,
          (
            event: { readonly senderFrame: unknown },
            ...args: ReadonlyArray<unknown>
          ) => Promise<unknown>
        >(),
        keys: [] as Array<(event: { readonly preventDefault: () => void }, input: unknown) => void>,
        sent: [] as Array<{ readonly channel: string; readonly args: ReadonlyArray<unknown> }>,
        bounds: [] as Array<Electron.Rectangle>,
        zooms: [] as Array<number>,
      };
      layers.push(layer);
      return {
        setBounds: (bounds) => void layer.bounds.push(bounds),
        setVisible: () => {},
        webContents: {
          on: ((event: string, listener: never) =>
            event === "before-input-event"
              ? void layer.keys.push(listener)
              : undefined) as ReturnType<Parts["openView"]>["webContents"]["on"],
          once: () => {},
          isDestroyed: () => false,
          setWindowOpenHandler: () => {},
          executeJavaScript: () => Promise.resolve(undefined),
          mainFrame: layerFrame,
          session: {
            setPermissionRequestHandler: () => {},
            protocol: { handle: () => {} },
            webRequest: { onBeforeRequest: () => {} },
          },
          ipc: {
            handle: (channel, ask) => void layer.handlers.set(channel, ask),
            on: () => {},
          },
          send: (channel, ...args) => void layer.sent.push({ channel, args }),
          getZoomFactor: () => 1,
          setZoomFactor: (factor) => void layer.zooms.push(factor),
          getZoomLevel: () => 0,
          setZoomLevel: () => {},
          reload: () => {},
          reloadIgnoringCache: () => {},
          toggleDevTools: () => {},
          loadURL: () => Promise.resolve(),
          focus: () => void events.push("focus layer"),
          isDevToolsFocused: () => false,
          close: () => {},
        },
      } satisfies ReturnType<Parts["openLayerView"]>;
    },
    showOpenDialog: (window, options) => {
      dialogs.push({ window, options });
      return dialogsLeft.shift() ?? Promise.reject(new Error("no GTK portal"));
    },
  };
  return {
    parts,
    userData,
    layers,
    additions,
    layerPreloads,
    hostSent,
    zoom,
    // The page at the position was zoomed by the person, as with Control and the mouse wheel.
    zoomed: (at: number, factor: number) => {
      zoom.factor = factor;
      pages[at]?.listeners.forEach(([event, listener]) => event === "zoom-changed" && listener());
    },
    // What the app's own page asks of the main process, as that page itself does or as another frame.
    askLayer: (channel: string, ...args: ReadonlyArray<unknown>) =>
      layers[0]?.handlers.get(channel)?.({ senderFrame: layerFrame }, ...args),
    askLayerFrom: (channel: string, senderFrame: unknown, ...args: ReadonlyArray<unknown>) =>
      layers[0]?.handlers.get(channel)?.({ senderFrame }, ...args),
    // A host's page sends a message, or asks and gets the answer, as its page itself does or as another frame.
    hostSends: (at: number, channel: string, value: unknown, senderFrame: unknown = mainFrame) =>
      hostChannels
        .filter((each) => each.at === at && each.channel === channel)
        .forEach(({ listener }) => listener({ senderFrame, returnValue: undefined }, value)),
    hostAsks: async (at: number, channel: string, senderFrame: unknown = mainFrame) => {
      const event = { senderFrame, returnValue: undefined as unknown };
      hostChannels
        .filter((each) => each.at === at && each.channel === channel)
        .forEach(({ listener }) => listener(event));
      await vi.waitFor(() => expect(event.returnValue).not.toBeUndefined());
      return event.returnValue;
    },
    // Presses a key in the app's own page, as Electron reports it.
    layerKey: (input: object) => {
      let prevented = false;
      const full = {
        type: "keyDown",
        code: "",
        control: false,
        alt: false,
        shift: false,
        meta: false,
        isAutoRepeat: false,
        ...input,
      };
      layers[0]?.keys.forEach((listener) =>
        listener({ preventDefault: () => void (prevented = true) }, full),
      );
      return prevented;
    },
    mainFrame,
    lockRequests,
    lock,
    minimized,
    // Another app of the same user data folder was started, and told this one.
    secondStart: (data: unknown) =>
      secondListeners.forEach((listener) => listener({}, [], "/", data)),
    registered,
    load,
    // Asks the app's scheme for a path, as the window does.
    fetch: (path: string) => handlers[0]?.(new Request(`app://pico${path}`)),
    // Tells that the view's page has loaded.
    ready: () =>
      pages.forEach(({ listeners }) =>
        listeners.forEach(([event, listener]) => event === "ready-to-show" && listener()),
      ),
    page,
    // The pages in the order they were opened, and what each does.
    pages,
    visibility,
    destroy,
    // Presses a key in the page at the position, as Electron reports it, and answers whether the page was denied it.
    key: (at: number, input: object) => {
      let prevented = false;
      const full = {
        type: "keyDown",
        code: "",
        control: false,
        alt: false,
        shift: false,
        meta: false,
        isAutoRepeat: false,
        ...input,
      };
      pages[at]?.keys.forEach((listener) =>
        listener({ preventDefault: () => void (prevented = true) }, full),
      );
      return prevented;
    },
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
