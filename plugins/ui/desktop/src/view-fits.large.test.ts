// @effect-diagnostics nodeBuiltinImport:off
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import type { ElectronApplication, Page } from "playwright";
import { tempDir } from "@usepico/kernel/testing";
import { BuiltApp, envWith, openApp } from "../test/electron.ts";

const sizes = async (app: ElectronApplication, page: Page) => ({
  content: await app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0]?.getContentSize()),
  page: await page.evaluate(() => [window.innerWidth, window.innerHeight]),
});

const fills = async (app: ElectronApplication, page: Page) => {
  const seen = await sizes(app, page);
  return seen.content?.join("x") === seen.page.join("x");
};

// A runner that cannot enter full screen fails here, so that the comparison is never made on a window that
// never changed.
const fullScreen = async (app: ElectronApplication, on: boolean) => {
  await app.evaluate(
    ({ BaseWindow }, enter) => BaseWindow.getAllWindows()[0]?.setFullScreen(enter),
    on,
  );
  await expect
    .poll(() => app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0]?.isFullScreen()), {
      timeout: 10_000,
      message: `this runner did not ${on ? "enter" : "leave"} full screen`,
    })
    .toBe(on);
};

layer(BuiltApp.layer, { excludeTestServices: true, timeout: "2 minutes" })(
  "the page of a window",
  (it) => {
    it.effect(
      "is as large as the window's content area at start, after a resize and in full screen and back",
      () =>
        Effect.gen(function* () {
          const dir = yield* BuiltApp;
          const home = yield* tempDir;
          const { app, page } = yield* openApp(dir, {
            userData: yield* tempDir,
            args: ["--home", home],
            env: envWith(home),
          });
          yield* Effect.promise(async () => {
            await page.waitForLoadState("load");
            const settles = (message: string) =>
              expect.poll(() => fills(app, page), { timeout: 10_000, message }).toBe(true);
            await settles("at start");
            await app.evaluate(({ BaseWindow }) =>
              BaseWindow.getAllWindows()[0]?.setSize(1111, 700),
            );
            await settles("after a resize");
            await fullScreen(app, true);
            await settles("in full screen");
            await fullScreen(app, false);
            await settles("after full screen");
          });
        }).pipe(Effect.scoped),
      90_000,
    );
  },
);
