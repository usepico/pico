import * as Effect from "effect/Effect";
import electronPath from "electron";
import { _electron, type ElectronApplication, type Page } from "playwright";
import { tempDir } from "@usepico/kernel/testing";
import { readFile } from "@usepico/ui-page/testing";
import { ownedBy } from "./owner.ts";

// The methods of the iOS app's Shell plugin (plugins/ui/mobile/ios/App/App/ShellPlugin.swift). A method the
// page calls that is missing here fails the call, as it does in an app that lacks it.
const methods = [
  "readHome",
  "readPairing",
  "writePairing",
  "pageStatus",
  "beginPage",
  "putPageFile",
  "finishPage",
  "pageOffered",
  "usePage",
  "pageStarted",
  "pageFailed",
  "atRoot",
  "showInstalledPage",
  "addListener",
];

// The host the app tells the page it is for, with the event the app sends when the page listens.
export const phoneHost = { name: "Studio Mac", hostId: "a41c7e09d3b25f68" };

// Outside Electron, the electron package's main export is the path of its binary.
const binary: unknown = electronPath;

const binaryOf = () => {
  if (typeof binary !== "string") throw new Error("the electron package names no binary");
  return binary;
};

// A window as wide as a phone that shows nothing until the caller loads the phone's page into it.
const phoneMain = `const { app, BrowserWindow } = require("electron");
app.whenReady().then(() => {
  const win = new BrowserWindow({ width: 390, height: 844, useContentSize: true, show: false });
  win.loadURL("about:blank");
  if (process.platform === "linux") {
    win.showInactive();
    // A window the size of the screen's height is the most the display lets it be made; this one sets the size of its page.
    win.setContentSize(390, 844);
  }
});
app.on("window-all-closed", () => app.quit());
`;

const idOf = (text: string): string => (JSON.parse(text) as { page?: string }).page ?? "";
const homeFileOf = (serverDir: string, text: string): string =>
  JSON.stringify({ serverDir, serverJson: { _tag: "Read", text } });

const serve = (dir: string) =>
  Effect.acquireRelease(
    Effect.sync(() =>
      Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        fetch: async (request) => {
          const path = new URL(request.url).pathname;
          const file = Bun.file(`${dir}${path === "/" ? "/index.html" : path}`);
          return (await file.exists()) ? new Response(file) : new Response("no", { status: 404 });
        },
      }),
    ),
    (server) => Effect.promise(() => server.stop(true)),
  );

export interface PhoneOptions {
  // Electron switches, such as the device scale factor.
  readonly args?: ReadonlyArray<string>;
  readonly env?: Readonly<Record<string, string | undefined>>;
}

interface PhoneWindow {
  readonly app: ElectronApplication;
  readonly page: Page;
  readonly logs: Array<string>;
  readonly arrived: Array<{ readonly at: number; readonly text: string }>;
  readonly subscribed: Array<string>;
}

// Loads the `phone` page that the home's daemon built into a 390 by 844 Electron window, with a stand-in for
// the bridge of the iOS app's Capacitor, and the touch input of a phone: a coarse pointer and no hover, which the
// page's styles ask about. The stand-in answers as the app does for a host that is paired, with a bar and the
// host's name, because the picture shows what a person with a paired host sees. The page reaches its daemon
// through a home file, which the real app never combines with a paired host: that file is only how this window
// finds the test's daemon.
export const phoneWindow = (home: string, { args = [], env = process.env }: PhoneOptions = {}) =>
  Effect.gen(function* () {
    const pages = `${home}/page`;
    const id = idOf(yield* readFile(`${pages}/current.json`));
    const server = yield* serve(`${pages}/${id}/phone`);
    const serverDir = `${home}/data/@usepico/server`;
    const dir = yield* tempDir;
    yield* Effect.promise(() => Bun.write(`${dir}/main.cjs`, phoneMain));
    const app = yield* Effect.acquireRelease(
      Effect.promise(() =>
        _electron.launch({
          executablePath: binaryOf(),
          args: [`${dir}/main.cjs`, `--user-data-dir=${dir}/data`, ...args],
          env: { ...env, ...ownedBy(process.pid) } as Record<string, string>,
        }),
      ),
      (opened) => Effect.promise(() => opened.close()),
    );
    const page = yield* Effect.promise(() => app.firstWindow());
    const touch = yield* Effect.promise(() => page.context().newCDPSession(page));
    yield* Effect.promise(() =>
      touch.send("Emulation.setTouchEmulationEnabled", { enabled: true }),
    );
    yield* Effect.promise(() =>
      page.exposeFunction("readHomeText", async () =>
        homeFileOf(serverDir, await Bun.file(`${serverDir}/server.json`).text()),
      ),
    );
    yield* Effect.promise(() =>
      page.addInitScript(
        ({ names, shown, host }) => {
          const answers: Record<string, unknown> = {
            pageStatus: {
              text: JSON.stringify({ shown, ready: null, refused: null, detour: false }),
            },
            // The app has a bar for a paired host.
            atRoot: { bar: true },
          };
          const listeners = new Map<string, (payload: unknown) => void>();
          (window as unknown as Record<string, unknown>)["Capacitor"] = {
            PluginHeaders: [
              {
                name: "Shell",
                methods: names.map((name) => ({
                  name,
                  rtype: name === "addListener" ? "callback" : "promise",
                })),
              },
            ],
            nativePromise: (_plugin: string, method: string) =>
              method === "readHome"
                ? (window as unknown as { readHomeText: () => Promise<string> })
                    .readHomeText()
                    .then((text) => ({ text }))
                : Promise.resolve(answers[method]),
            nativeCallback: (
              _plugin: string,
              _method: string,
              options: { eventName: string },
              callback: (payload: unknown) => void,
            ) => {
              listeners.set(options.eventName, callback);
              // The app tells a page the name of its host as soon as the page listens for it.
              if (options.eventName === "host") void Promise.resolve().then(() => callback(host));
              return Promise.resolve(options.eventName);
            },
          };
        },
        { names: methods, shown: id, host: phoneHost },
      ),
    );
    const logs: Array<string> = [];
    page.on("console", (m) => logs.push(`${m.type()} ${m.text().slice(0, 300)}`));
    page.on("pageerror", (e) => logs.push(`pageerror ${String(e).slice(0, 300)}`));
    const arrived: PhoneWindow["arrived"] = [];
    const subscribed: Array<string> = [];
    page.on("websocket", (socket) => {
      socket.on("framereceived", ({ payload }) => {
        const text = String(payload);
        if (text.includes('"lines"'))
          arrived.push({ at: Number(process.hrtime.bigint() / 1_000_000n), text });
      });
      socket.on("framesent", ({ payload }) => {
        if (String(payload).includes("pico/shell/tail")) subscribed.push(String(payload));
      });
    });
    yield* Effect.promise(() => page.goto(`http://127.0.0.1:${server.port}/`));
    return { app, page, logs, arrived, subscribed } satisfies PhoneWindow;
  });
