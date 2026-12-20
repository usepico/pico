// Builds the desktop app once into a temporary directory and opens it in Electron, hidden, with a
// fresh or given user data directory, through Playwright's Electron driver.
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import electronPath from "electron";
import { _electron, type ElectronApplication, type Page } from "playwright";
import { tempDir } from "@usepico/kernel/testing";
import { build } from "@usepico/ui-desktop/build";

// Outside Electron, the electron package's main export is the path of its binary.
const binary: unknown = electronPath;

// The directory of the built app, built once for every test that shares the layer.
export class BuiltApp extends Context.Service<BuiltApp, string>()("test/BuiltApp") {
  static readonly layer = Layer.effect(
    BuiltApp,
    Effect.gen(function* () {
      const dir = yield* tempDir;
      yield* Effect.promise(() => build(dir));
      return dir;
    }),
  );
}

export interface Window {
  readonly app: ElectronApplication;
  readonly page: Page;
}

// The window stays open until the scope closes or the test calls quit, which quits the app the way
// closing its window does.
export const openApp = (
  dir: string,
  {
    userData,
    args,
    env,
  }: {
    readonly userData: string;
    readonly args: ReadonlyArray<string>;
    readonly env: Readonly<Record<string, string>>;
  },
) =>
  Effect.acquireRelease(
    Effect.promise(async (): Promise<Window> => {
      if (typeof binary !== "string") throw new Error("the electron package names no binary");
      const app = await _electron.launch({
        executablePath: binary,
        args: [dir, `--user-data-dir=${userData}`, "--background", ...args],
        env,
      });
      return { app, page: await app.firstWindow() };
    }),
    ({ app }) => Effect.promise(() => app.close()),
  );

export const quit = ({ app }: Window) => Effect.promise(() => app.close());
