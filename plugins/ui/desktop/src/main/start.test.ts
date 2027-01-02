import { describe, expect, it } from "@effect/vitest";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { start } from "@usepico/ui-desktop/main";
import { appDir, fakeElectron, item, blankLayer } from "../../test/fake-electron.ts";

const launched = async (switches: ReadonlyArray<string>, platform: NodeJS.Platform) => {
  const electron = fakeElectron(switches);
  await start(electron.parts, {
    argv: [],
    env: { PICO_HOME: "/homes/a" },
    dir: appDir,
    layer: blankLayer,
    platform,
  });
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

  it("shows its window once the page is ready to show, and not before", async () => {
    const electron = fakeElectron([]);
    await start(electron.parts, {
      argv: [],
      env: { PICO_HOME: "/homes/a" },
      dir: appDir,
      layer: blankLayer,
      platform: "darwin",
    });
    expect(electron.events).toStrictEqual(["ready"]);
    electron.ready();
    expect(electron.events).toStrictEqual(["ready", "show"]);
  });

  it("hides the title bar of its window on macOS, with the system's buttons over the page, and keeps the system's title bar on Windows and Linux", async () => {
    const titleBars = [];
    for (const platform of ["darwin", "win32", "linux"] as const) {
      const electron = fakeElectron([]);
      await start(electron.parts, {
        argv: [],
        env: { PICO_HOME: "/homes/a" },
        dir: appDir,
        layer: blankLayer,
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
      layer: blankLayer,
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
      layer: blankLayer,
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
      layer: blankLayer,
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
      layer: blankLayer,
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
      layer: blankLayer,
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
      layer: blankLayer,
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
    learn?.click?.(item({}), undefined, "event" as unknown as Electron.KeyboardEvent);
    expect(clicks).toStrictEqual(["event undefined contents"]);
  });

  it("closes its window from the moved close item", async () => {
    const electron = fakeElectron([]);
    await start(electron.parts, {
      argv: [],
      env: { PICO_HOME: "/homes/a" },
      dir: appDir,
      layer: blankLayer,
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
      layer: blankLayer,
      platform: "darwin",
    });
    await electron.askClose();
    expect(electron.closes).toStrictEqual(["close"]);
    await expect(electron.askClose({})).rejects.toThrow();
    expect(electron.closes).toStrictEqual(["close"]);
  });

  it("closes the window once its page has written and been closed with its unload handlers, and keeps it open when a handler cancels, writing and asking again at the next close", async () => {
    const electron = fakeElectron([]);
    await start(electron.parts, {
      argv: [],
      env: { PICO_HOME: "/homes/a" },
      dir: appDir,
      layer: blankLayer,
      platform: "darwin",
    });
    const unloading = () =>
      electron.events.filter((event) => event === "write page" || event.startsWith("close view"));
    electron.page.answer = "will-prevent-unload";
    expect(electron.emit("close")).toBe(true);
    for (let turn = 0; turn < 20; turn += 1) await Promise.resolve();
    expect(unloading()).toStrictEqual(["write page", "close view after beforeunload"]);
    expect(electron.closes).toStrictEqual([]);
    electron.page.answer = "destroyed";
    expect(electron.emit("close")).toBe(true);
    for (let turn = 0; turn < 20; turn += 1) await Promise.resolve();
    expect(unloading()).toStrictEqual([
      "write page",
      "close view after beforeunload",
      "write page",
      "close view after beforeunload",
    ]);
    expect(electron.closes).toStrictEqual(["close"]);
  });

  it("closes its window when its page closes itself, and whatever else closed the page", async () => {
    const electron = fakeElectron([]);
    await start(electron.parts, {
      argv: [],
      env: { PICO_HOME: "/homes/a" },
      dir: appDir,
      layer: blankLayer,
      platform: "darwin",
    });
    expect(electron.closes).toStrictEqual([]);
    electron.page.destroy();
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
        layer: blankLayer,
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
});
