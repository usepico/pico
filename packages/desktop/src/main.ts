import * as NodePath from "@effect/platform-node/NodePath";
import * as Effect from "effect/Effect";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import type * as Electron from "electron";
import type { Connection } from "./bridge.ts";
import { channels } from "./channels.ts";
import { openClientDb, SqlCall } from "./client-db.ts";
import { connectionTo, explainUnopened } from "./connection.ts";
import { homeFrom } from "./home.ts";
import { menuTemplate } from "./menu.ts";
import { windowOptions } from "./window.ts";

export { type Bridge, UnopenedReason } from "./bridge.ts";
export { channels } from "./channels.ts";
export { contentSecurityPolicy } from "./window.ts";

// The parts of Electron the main process uses, so a test can stand in for them.
export interface ElectronParts {
  readonly app: {
    readonly commandLine: {
      readonly getSwitchValue: (name: string) => string;
      readonly hasSwitch: (name: string) => boolean;
    };
    readonly setActivationPolicy: (policy: "accessory") => void;
    readonly getPath: (name: "home" | "userData") => string;
    readonly setPath: (name: "userData", path: string) => void;
    readonly whenReady: () => Promise<void>;
    readonly on: {
      (event: "window-all-closed", listener: () => void): void;
      (event: "will-quit", listener: () => void): void;
    };
    readonly quit: () => void;
  };
  readonly ipcMain: Pick<Electron.IpcMain, "handle"> & {
    readonly on: (channel: string, listener: (event: { returnValue: unknown }) => void) => void;
  };
  readonly openWindow: (options: Electron.BrowserWindowConstructorOptions) => Window;
  readonly setApplicationMenu: (
    template: ReadonlyArray<Electron.MenuItemConstructorOptions>,
  ) => void;
}

export interface Window {
  readonly loadFile: (path: string) => Promise<void>;
  readonly webContents: {
    readonly on: (
      event: "will-navigate",
      listener: (event: { preventDefault(): void }) => void,
    ) => void;
    readonly setWindowOpenHandler: (handler: () => { readonly action: "deny" }) => void;
  };
}

export interface Launch {
  readonly argv: ReadonlyArray<string>;
  readonly env: Readonly<Record<string, string | undefined>>;
  // The directory that holds the built main.js, preload.cjs and index.html.
  readonly dir: string;
  readonly platform: NodeJS.Platform;
}

const absolute = (dir: string) =>
  Effect.runSync(
    Effect.gen(function* () {
      const path = yield* Path.Path;
      return path.resolve(dir);
    }).pipe(Effect.provide(NodePath.layer)),
  );

export const start = (
  { app, ipcMain, openWindow, setApplicationMenu }: ElectronParts,
  { argv, env, dir, platform }: Launch,
) => {
  // Set before ready: an accessory app shows no Dock icon and never takes the front, even at launch.
  const background = app.commandLine.hasSwitch("background");
  if (background && platform === "darwin") app.setActivationPolicy("accessory");
  const userData = app.commandLine.getSwitchValue("user-data-dir");
  if (userData !== "") app.setPath("userData", absolute(userData));
  const home = homeFrom(argv, env, app.getPath("home"));
  ipcMain.handle(channels.connection, () =>
    home._tag === "Home"
      ? Effect.runPromise(connectionTo(absolute(home.dir)))
      : Promise.resolve<Connection>({ _tag: "Unreachable", problem: home.problem }),
  );
  ipcMain.handle(channels.unopened, (_event, endpoint: unknown) =>
    Effect.runPromise(explainUnopened(endpoint)),
  );
  app.on("window-all-closed", () => app.quit());
  return app.whenReady().then(() => {
    setApplicationMenu(menuTemplate(platform));
    const db = openClientDb(`${app.getPath("userData")}/client.db`);
    app.on("will-quit", () => db.close());
    ipcMain.on(channels.load, (event) => {
      event.returnValue = db.load();
    });
    ipcMain.handle(channels.sql, (_event, ...args: ReadonlyArray<unknown>) =>
      db.run(Schema.decodeUnknownSync(SqlCall)(args)),
    );
    const window = openWindow(windowOptions(`${dir}/preload.cjs`, { show: !background }));
    window.webContents.on("will-navigate", (event) => event.preventDefault());
    window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    return window.loadFile(`${dir}/index.html`);
  });
};
