import { describe, expect, it } from "@effect/vitest";
import type * as Electron from "electron";
import { type ElectronParts, start } from "@usepico/ui-desktop/main";

// Electron's app, protocol and BrowserWindow as far as the main process uses them, recording what
// the app was told in order, with "ready" where whenReady resolved, and each window's options.
const fakeElectron = (switches: ReadonlyArray<string>) => {
  const events: Array<string> = [];
  const windows: Array<Electron.BrowserWindowConstructorOptions> = [];
  const parts: ElectronParts = {
    app: {
      commandLine: { hasSwitch: (name) => switches.includes(name) },
      setActivationPolicy: (policy) => void events.push(`policy ${policy}`),
      whenReady: () => Promise.resolve().then(() => void events.push("ready")),
      on: () => {},
      quit: () => {},
    },
    protocol: { registerSchemesAsPrivileged: () => {}, handle: () => {} },
    openWindow: (options) => {
      windows.push(options);
      return {
        webContents: {
          on: () => {},
          setWindowOpenHandler: () => {},
          executeJavaScript: () => Promise.resolve(),
        },
        on: () => {},
        close: () => {},
        loadURL: () => Promise.resolve(),
      };
    },
  };
  return { parts, events, windows };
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
});
