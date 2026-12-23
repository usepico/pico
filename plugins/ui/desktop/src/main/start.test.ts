import { describe, expect, it } from "@effect/vitest";
import type * as Electron from "electron";
import { type ElectronParts, start } from "@usepico/ui-desktop/main";

// Electron's app, protocol and BrowserWindow as far as the main process uses them, recording what
// the app was told in order, with "ready" where whenReady resolved, and each window's options.
const fakeElectron = (switches: ReadonlyArray<string>) => {
  const events: Array<string> = [];
  const windows: Array<Electron.BrowserWindowConstructorOptions> = [];
  const opened: Array<string> = [];
  const openHandlers: Array<(details: { readonly url: string }) => { readonly action: "deny" }> =
    [];
  const parts: ElectronParts = {
    app: {
      commandLine: { hasSwitch: (name) => switches.includes(name) },
      setActivationPolicy: (policy) => void events.push(`policy ${policy}`),
      whenReady: () => Promise.resolve().then(() => void events.push("ready")),
      on: () => {},
      quit: () => {},
    },
    protocol: { registerSchemesAsPrivileged: () => {}, handle: () => {} },
    openExternal: (url) => Promise.resolve(void opened.push(url)),
    openWindow: (options) => {
      windows.push(options);
      return {
        webContents: {
          on: () => {},
          setWindowOpenHandler: (handler) => void openHandlers.push(handler),
          executeJavaScript: () => Promise.resolve(),
        },
        on: () => {},
        close: () => {},
        loadURL: () => Promise.resolve(),
      };
    },
  };
  return { parts, events, windows, opened, openHandlers };
};

const launched = async (switches: ReadonlyArray<string>, platform: NodeJS.Platform) => {
  const electron = fakeElectron(switches);
  await start(electron.parts, { argv: [], env: { PICO_HOME: "/homes/a" }, dir: "/app", platform });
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
    expect(await launched([], "darwin")).toStrictEqual({ events: ["ready"], show: [true] });
  });

  it("opens an http, https or mailto URL the window would open in a new window with the system's app for it, any other URL nowhere, and never a window", async () => {
    const electron = fakeElectron([]);
    await start(electron.parts, {
      argv: [],
      env: { PICO_HOME: "/homes/a" },
      dir: "/app",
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
});
