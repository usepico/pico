// @effect-diagnostics nodeBuiltinImport:off
import { mkdir, writeFile } from "node:fs/promises";
import * as Effect from "effect/Effect";
import { tempDir } from "@usepico/kernel/testing";
import { droppingProxy } from "./dropping-proxy.ts";
import { BuiltApp, envWith, openApp, shownOnLinux } from "./electron.ts";
import { filesDemo } from "./files-ui-plugin.ts";
import { picoHomeWith, startDaemon } from "./pico.ts";
import { written } from "./user-plugins.ts";
import { openFromMenu, panels, promise, settled, tabIn } from "./window-tabs.ts";

const demo = "me/files-demo/demo";

// A window on a pico whose folder data has the files, with a tab that opens each of them by its name.
export const pdfWindow = (
  files: Readonly<Record<string, Uint8Array | string>>,
  { toml = "", args = [] }: { readonly toml?: string; readonly args?: ReadonlyArray<string> } = {},
) =>
  Effect.gen(function* () {
    const home = yield* picoHomeWith(toml);
    const data = `${home.dir}/data`;
    yield* promise(async () => {
      await mkdir(data, { recursive: true });
      for (const [name, bytes] of Object.entries(files)) await writeFile(`${data}/${name}`, bytes);
    });
    const openings = Object.keys(files).map((name) => ({ label: name, path: `${data}/${name}` }));
    yield* written(home.home, "files-demo", filesDemo(openings));
    const daemon = yield* startDaemon(home);
    const proxy = yield* droppingProxy(home.home);
    const window = yield* openApp(yield* BuiltApp, {
      userData: yield* tempDir,
      args: ["--home", proxy.home, ...args],
      env: envWith(yield* tempDir),
    });
    yield* shownOnLinux(window);
    const { page } = window;
    yield* settled(panels(window), (shown) => shown.length === 1);
    yield* openFromMenu(window, 0, demo);
    const open = (name: string) =>
      promise(async () => {
        await tabIn(window, 0, demo).click();
        await page.getByRole("button", { name, exact: true }).click();
      });
    const close = (name: string) =>
      promise(async () => {
        const tab = tabIn(window, 0, name);
        await tab.click();
        await tab.getByRole("button", { name: /^Close/u }).click();
      });
    const view = (name: string) =>
      page.getByTestId("pdf-ui/pages").and(page.getByRole("region", { name, exact: true }));
    const sheet = (name: string, number: number) =>
      view(name).getByRole("region", { name: new RegExp(`^Page ${number} of `, "u") });
    const drawn = (name: string, number: number) =>
      promise(() => sheet(name, number).locator("canvas").waitFor({ timeout: 30_000 }));
    return { home, data, daemon, proxy, window, page, open, close, view, sheet, drawn };
  });
