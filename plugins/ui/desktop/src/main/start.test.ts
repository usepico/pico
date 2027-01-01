import { afterAll, describe, expect, it } from "@effect/vitest";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type * as Electron from "electron";
import { start } from "@usepico/ui-desktop/main";

type Parts = Parameters<typeof start>[0];

// The folder of the window code that runs, and the user data folder of the app.
const appDir = mkdtempSync(join(realpathSync(tmpdir()), "start-app-"));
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
const item = (init: object) => init as Electron.MenuItem;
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

const fakeElectron = (switches: ReadonlyArray<string>, menu: Electron.Menu = defaultMenu) => {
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
  const navigations: Array<Parameters<ReturnType<Parts["openWindow"]>["webContents"]["on"]>[1]> =
    [];
  const loaded: Array<string> = [];
  const readyListeners: Array<() => void> = [];
  const permissionHandlers: Array<
    Parameters<
      ReturnType<Parts["openWindow"]>["webContents"]["session"]["setPermissionRequestHandler"]
    >[0]
  > = [];
  const mainFrame = {};
  const handlers: Array<(request: Request) => Response | Promise<Response>> = [];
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
      registerSchemesAsPrivileged: () => {},
      handle: (_scheme, handler) => void handlers.push(handler),
    },
    menu: {
      current: () => menu,
      install: (template) => void installed.push(template),
    },
    openExternal: (url) => Promise.resolve(void opened.push(url)),
    openPath: (path) => Promise.resolve(void openedPaths.push(path)).then(() => ""),
    showItemInFolder: (path) => void shownPaths.push(path),
    openWindow: (options) => {
      windows.push(options);
      const window = {
        webContents: {
          on: (_, listener) => void navigations.push(listener),
          setWindowOpenHandler: (handler) => void openHandlers.push(handler),
          executeJavaScript: () => Promise.resolve(),
          mainFrame,
          session: {
            setPermissionRequestHandler: (handler) => void permissionHandlers.push(handler),
          },
          ipc: {
            handle: (channel, ask) => {
              if (channel === "pico:choose-folder") asks.push(ask);
              if (channel === "pico:close-window") closeAsks.push(ask);
              if (channel === "pico:open-file") openAsks.push(ask);
            },
          },
        },
        on: () => {},
        once: (_, listener) => void readyListeners.push(listener),
        show: () => void events.push("show"),
        close: () => void closes.push("close"),
        loadURL: (url) => Promise.resolve(void loaded.push(url)),
      } satisfies ReturnType<Parts["openWindow"]>;
      made.push(window);
      return window;
    },
    showOpenDialog: (window, options) => {
      dialogs.push({ window, options });
      return dialogsLeft.shift() ?? Promise.reject(new Error("no GTK portal"));
    },
  };
  return {
    parts,
    // Asks the app's scheme for a path, as the window does.
    fetch: (path: string) => handlers[0]?.(new Request(`app://pico${path}`)),
    // Tells that the window's page is ready to show.
    ready: () => readyListeners.forEach((listener) => listener()),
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

const launched = async (switches: ReadonlyArray<string>, platform: NodeJS.Platform) => {
  const electron = fakeElectron(switches);
  await start(electron.parts, { argv: [], env: { PICO_HOME: "/homes/a" }, dir: appDir, platform });
  electron.ready();
  return { events: electron.events, show: electron.windows.map((options) => options.show) };
};

describe("the desktop app's main process", () => {
  it("with --background, opens its window hidden and, on macOS, becomes an accessory app before it is ready, so it never takes the front", async () => {
    expect(await launched(["background"], "darwin")).toStrictEqual({
      events: ["policy accessory", "ready"],
      show: [false],
    });
    expect(await launched(["background"], "linux")).toStrictEqual({
      events: ["ready"],
      show: [false],
    });
    expect(await launched([], "darwin")).toStrictEqual({
      events: ["ready", "show"],
      show: [false],
    });
  });

  it("hides the title bar of its window on macOS, with the system's buttons over the page, and keeps the system's title bar on Windows and Linux", async () => {
    const titleBars = [];
    for (const platform of ["darwin", "win32", "linux"] as const) {
      const electron = fakeElectron([]);
      await start(electron.parts, {
        argv: [],
        env: { PICO_HOME: "/homes/a" },
        dir: appDir,
        platform,
      });
      const [{ titleBarStyle, titleBarOverlay, trafficLightPosition } = {}] = electron.windows;
      titleBars.push({ platform, titleBarStyle, titleBarOverlay, trafficLightPosition });
    }
    expect(titleBars).toStrictEqual([
      {
        platform: "darwin",
        titleBarStyle: "hidden",
        titleBarOverlay: true,
        trafficLightPosition: { x: 16, y: 14 },
      },
      {
        platform: "win32",
        titleBarStyle: undefined,
        titleBarOverlay: undefined,
        trafficLightPosition: undefined,
      },
      {
        platform: "linux",
        titleBarStyle: undefined,
        titleBarOverlay: undefined,
        trafficLightPosition: undefined,
      },
    ]);
  });

  it("grants a permission to the page itself and refuses it to any frame of the page", async () => {
    const electron = fakeElectron([]);
    await start(electron.parts, {
      argv: [],
      env: { PICO_HOME: "/homes/a" },
      dir: appDir,
      platform: "darwin",
    });
    expect([electron.permission(true), electron.permission(false)]).toStrictEqual([
      [true],
      [false],
    ]);
  });

  it("lets the window open its own page again, and leave it for no other", async () => {
    const electron = fakeElectron([]);
    await start(electron.parts, {
      argv: [],
      env: { PICO_HOME: "/homes/a" },
      dir: appDir,
      platform: "darwin",
    });
    const [page = ""] = electron.loaded;
    const stopped = [page, "https://example.com/", "app://pico/index.html"].map((url) => {
      let prevented = false;
      for (const listener of electron.navigations)
        listener({
          url,
          preventDefault: () => {
            prevented = true;
          },
        });
      return prevented;
    });
    expect(stopped).toStrictEqual([false, true, true]);
  });

  it("opens an http, https or mailto URL the window would open in a new window with the system's app for it, any other URL nowhere, and never a window", async () => {
    const electron = fakeElectron([]);
    await start(electron.parts, {
      argv: [],
      env: { PICO_HOME: "/homes/a" },
      dir: appDir,
      platform: "darwin",
    });
    const urls = [
      "https://example.com/a?b=1",
      "HTTP://Example.com",
      "mailto:a@example.com",
      "file:///etc/hosts",
      "javascript:alert(1)",
      "data:text/html,hi",
      "app://pico/x",
      "./docs/x.md",
      "ssh://example.com",
    ];
    const actions = urls.flatMap((url) => electron.openHandlers.map((handler) => handler({ url })));
    expect({ windows: electron.windows.length, actions, opened: electron.opened }).toStrictEqual({
      windows: 1,
      actions: urls.map(() => ({ action: "deny" })),
      opened: ["https://example.com/a?b=1", "http://example.com/", "mailto:a@example.com"],
    });
  });

  it("answers the page that asks for a folder with the one the user chose in the system's dialog of its window, that the user cancelled, or why there was no dialog", async () => {
    const electron = fakeElectron([]);
    await start(electron.parts, {
      argv: [],
      env: { PICO_HOME: "/homes/a" },
      dir: appDir,
      platform: "darwin",
    });
    const { promise: first, resolve } = Promise.withResolvers<{
      canceled: boolean;
      filePaths: Array<string>;
    }>();
    electron.dialogsLeft.push(first, Promise.resolve({ canceled: true, filePaths: [] }));
    const chosen = electron.ask();
    const whileOpen = await electron.ask();
    resolve({ canceled: false, filePaths: ["/a/demo"] });
    const answers = [await chosen, whileOpen, await electron.ask(), await electron.ask()];
    expect(answers).toStrictEqual([
      { _tag: "Chosen", path: "/a/demo" },
      { _tag: "Cancelled" },
      { _tag: "Cancelled" },
      { _tag: "Failed", reason: "no GTK portal" },
    ]);
    const options = { properties: ["openDirectory", "createDirectory"] };
    expect(electron.dialogs).toStrictEqual(
      Array.from({ length: 3 }, () => ({ window: electron.made[0], options })),
    );
    await expect(electron.ask({})).rejects.toThrow();
    expect(electron.dialogs).toHaveLength(3);
  });

  it("replaces the application menu with Electron's default, its close item on Shift+Command+W and nothing on Command+W", async () => {
    const electron = fakeElectron([]);
    await start(electron.parts, {
      argv: [],
      env: { PICO_HOME: "/homes/a" },
      dir: appDir,
      platform: "darwin",
    });
    expect(electron.installed).toStrictEqual([
      [
        {
          role: "filemenu",
          submenu: [
            {
              label: "Close Window",
              accelerator: "CmdOrCtrl+Shift+W",
              click: expect.any(Function),
            },
          ],
        },
        {
          role: "editmenu",
          submenu: [
            { role: "copy" },
            { type: "separator", label: "" },
            { type: "submenu", label: "Speech", submenu: [{ role: "startspeaking" }] },
          ],
        },
      ],
    ]);
  });

  it("keeps what an item of the menu with no role does, and the options it sets", async () => {
    const clicks: Array<string> = [];
    const help = {
      items: [
        item({
          role: "help",
          type: "submenu",
          label: "Help",
          submenu: {
            items: [
              item({
                role: null,
                type: "normal",
                label: "Learn More",
                accelerator: "F1",
                sublabel: "electronjs.org",
                click: (event: unknown, window: unknown, contents: unknown) =>
                  void clicks.push(`${String(event)} ${String(window)} ${String(contents)}`),
              }),
              item({ role: null, type: "normal", label: "Old", enabled: false, click: () => {} }),
              item({ role: null, type: "checkbox", label: "Tips", checked: true, click: () => {} }),
              item({ role: null, type: "separator", label: "" }),
            ],
          } as Electron.Menu,
        }),
      ],
    } as Electron.Menu;
    const electron = fakeElectron([], help);
    await start(electron.parts, {
      argv: [],
      env: { PICO_HOME: "/homes/a" },
      dir: appDir,
      platform: "darwin",
    });
    const [[{ submenu = [] } = {}] = []] = electron.installed;
    const [learn, old, tips, separator] =
      submenu as ReadonlyArray<Electron.MenuItemConstructorOptions>;
    expect(learn).toMatchObject({
      type: "normal",
      label: "Learn More",
      accelerator: "F1",
      sublabel: "electronjs.org",
    });
    expect(old).toMatchObject({ enabled: false });
    expect(tips).toMatchObject({ type: "checkbox", checked: true });
    expect(separator).toStrictEqual({ type: "separator", label: "" });
    const window = { webContents: "contents" } as unknown as Electron.BaseWindow;
    learn?.click?.(item({}), window, "event" as unknown as Electron.KeyboardEvent);
    expect(clicks).toStrictEqual(["event [object Object] contents"]);
  });

  it("closes its window from the moved close item", async () => {
    const electron = fakeElectron([]);
    await start(electron.parts, {
      argv: [],
      env: { PICO_HOME: "/homes/a" },
      dir: appDir,
      platform: "darwin",
    });
    const [[file] = []] = electron.installed;
    const [close] = (file?.submenu ?? []) as unknown as Array<{ click: () => void }>;
    close?.click();
    expect(electron.closes).toStrictEqual(["close"]);
  });

  it("closes its window when the page asks, and for no other frame", async () => {
    const electron = fakeElectron([]);
    await start(electron.parts, {
      argv: [],
      env: { PICO_HOME: "/homes/a" },
      dir: appDir,
      platform: "darwin",
    });
    await electron.askClose();
    expect(electron.closes).toStrictEqual(["close"]);
    await expect(electron.askClose({})).rejects.toThrow();
    expect(electron.closes).toStrictEqual(["close"]);
  });

  it("opens a file in the system's default app when the page asks, and for no other frame", async () => {
    const dir = mkdtempSync(join(realpathSync(tmpdir()), "start-open-"));
    try {
      const pdf = join(dir, "report.pdf");
      writeFileSync(pdf, "%PDF-");
      const electron = fakeElectron([]);
      await start(electron.parts, {
        argv: [],
        env: { PICO_HOME: "/homes/a" },
        dir: appDir,
        platform: "linux",
      });
      await expect(electron.askOpen(pdf, {})).rejects.toThrow();
      expect(electron.openedPaths).toStrictEqual([]);
      expect(await electron.askOpen(pdf)).toStrictEqual({ _tag: "Opened" });
      expect(electron.openedPaths).toStrictEqual([pdf]);
      expect(await electron.askOpen("report.pdf")).toStrictEqual({
        _tag: "Failed",
        reason: "the path is not absolute",
      });
      expect(electron.openedPaths).toHaveLength(1);
      expect(electron.shownPaths).toStrictEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  describe("when the page of the home brings window code", () => {
    const sha = (text: string) => createHash("sha256").update(text).digest("hex");

    // A home whose current page has the id and the given window code.
    // listed is what its page.json says the files hash to, when that is not what they are.
    const homeWith = (id: string, main: string, preload: string, listed = { main, preload }) => {
      const home = mkdtempSync(join(realpathSync(tmpdir()), "start-home-"));
      const desktop = join(home, "page", id, "desktop");
      mkdirSync(desktop, { recursive: true });
      writeFileSync(join(desktop, "index.html"), "<p>the page</p>");
      writeFileSync(join(desktop, "main.js"), main);
      writeFileSync(join(desktop, "preload.cjs"), preload);
      const file = (path: string, text: string) => ({
        path,
        sha256: sha(text),
        size: text.length,
        type: "text/plain",
      });
      writeFileSync(
        join(home, "page", id, "page.json"),
        JSON.stringify({
          id,
          version: "1",
          shells: {
            desktop: [
              file("index.html", "<p>the page</p>"),
              file("main.js", listed.main),
              file("preload.cjs", listed.preload),
            ],
            phone: [],
          },
        }),
      );
      writeFileSync(
        join(home, "page", "current.json"),
        JSON.stringify({ page: id, plugins: [], previous: null, pid: 1 }),
      );
      return home;
    };

    const opened = async (home: string, failed?: string) => {
      const electron = fakeElectron([]);
      await start(electron.parts, {
        argv: [],
        env: { PICO_HOME: home },
        dir: appDir,
        failed,
        platform: "linux",
      });
      const response = await electron.fetch("/index.html");
      return { status: response?.status, text: await response?.text(), events: electron.events };
    };

    const id = "0123456789ab";
    const own = { main: "// the window code", preload: "// the preload script" };

    it("serves the page, and starts nothing again, when its window code is the code that runs", async () => {
      const home = homeWith(id, own.main, own.preload);
      try {
        expect(await opened(home)).toStrictEqual({
          status: 200,
          text: "<p>the page</p>",
          events: ["ready"],
        });
      } finally {
        rmSync(home, { recursive: true, force: true });
      }
    });

    it("starts the app again, once, when the page's window code differs, and leaves the window on its page meanwhile", async () => {
      for (const changed of [
        { main: "// another window code", preload: own.preload },
        { main: own.main, preload: "// another preload script" },
      ]) {
        const home = homeWith(id, changed.main, changed.preload);
        try {
          expect(await opened(home)).toStrictEqual({
            status: 204,
            text: "",
            events: ["ready", "relaunch", "quit"],
          });
        } finally {
          rmSync(home, { recursive: true, force: true });
        }
      }
    });

    it("does not start the app again for files that are the code that runs, whatever their page.json lists", async () => {
      const home = homeWith(id, own.main, own.preload, {
        main: "// a hash that is none of the file's",
        preload: "// and another",
      });
      try {
        expect(await opened(home)).toStrictEqual({
          status: 200,
          text: "<p>the page</p>",
          events: ["ready"],
        });
      } finally {
        rmSync(home, { recursive: true, force: true });
      }
    });

    it("does not start the app again for a page whose window code did not load", async () => {
      const home = homeWith(id, "// another window code", own.preload);
      try {
        expect(await opened(home, id)).toStrictEqual({
          status: 200,
          text: "<p>the page</p>",
          events: ["ready"],
        });
      } finally {
        rmSync(home, { recursive: true, force: true });
      }
    });

    it("starts the app again for a newer page after one whose window code did not load", async () => {
      const home = homeWith("ba9876543210", "// another window code", own.preload);
      try {
        expect((await opened(home, id)).events).toStrictEqual(["ready", "relaunch", "quit"]);
      } finally {
        rmSync(home, { recursive: true, force: true });
      }
    });

    it("runs the preload script from a copy that the removal of the page does not take", async () => {
      const electron = fakeElectron([]);
      await start(electron.parts, {
        argv: [],
        env: { PICO_HOME: "/homes/a" },
        dir: appDir,
        platform: "linux",
      });
      const [{ webPreferences: { preload = "" } = {} } = {}] = electron.windows;
      expect(preload.startsWith(appDir)).toBe(false);
      expect(readFileSync(preload, "utf8")).toBe(own.preload);
    });
  });
});
