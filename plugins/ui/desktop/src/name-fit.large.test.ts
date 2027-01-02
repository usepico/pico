import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { tempDir } from "@usepico/kernel/testing";
import { BuiltApp } from "../test/electron.ts";
import { layerPageOf, writeHostsFile } from "../test/hosts.ts";
import { launch, promise } from "../test/layout-window.ts";
import { FirstParty, picoHomeWith, startDaemon } from "../test/pico.ts";

const longName = "Harbor MacBook Pro Max Ultra Edition/pico-dev";

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.hooked), {
  excludeTestServices: true,
  timeout: "3 minutes",
})("the name of a host in the strip", (it) => {
  it.effect(
    "is cut in the computer's part and never in the folder, and gives way before the button that follows it, in a window of any width, light and dark and in a theme of the host's own",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith();
        yield* startDaemon(home);
        const userData = yield* tempDir;
        writeHostsFile(userData, [{ home: home.home, name: longName }], home.home);
        const window = yield* launch(home.home, userData);
        const { page } = window;
        yield* promise(async () => {
          await page.locator(".pico-bar").waitFor({ timeout: 30_000 });
          await expect.poll(() => layerPageOf(window), { timeout: 20_000 }).toBeDefined();
          const layerPage = layerPageOf(window);
          if (layerPage === undefined) throw new Error("no app page");
          const measure = async () => ({
            name: await layerPage.evaluate(() => {
              const button = document.querySelector(".hosts-button")?.getBoundingClientRect();
              const computer = document.querySelector<HTMLElement>(".computer");
              const folder = document.querySelector<HTMLElement>(".folder");
              return {
                right: button?.right ?? 0,
                computerCut: (computer?.scrollWidth ?? 0) > (computer?.clientWidth ?? 0),
                folderCut: (folder?.scrollWidth ?? 0) > (folder?.clientWidth ?? 0),
              };
            }),
            toggle: await page.locator(".pico-sidebar-toggle").boundingBox(),
          });
          for (const scheme of ["light", "dark"] as const) {
            await page.evaluate((next) => {
              document.documentElement.style.colorScheme = next;
            }, scheme);
            for (const width of [1100, 820, 640, 480]) {
              await window.app.evaluate(({ BaseWindow }, wanted) => {
                BaseWindow.getAllWindows()[0]?.setContentSize(wanted, 700);
              }, width);
              await expect
                .poll(
                  async () => {
                    const { name, toggle } = await measure();
                    return toggle !== null && name.right <= toggle.x;
                  },
                  {
                    timeout: 10_000,
                    message: `no overlap with the toggle at ${width} px, ${scheme}`,
                  },
                )
                .toBe(true);
              const { name } = await measure();
              // The folder is read whole down to the narrowest window, and the computer's part gives way.
              expect(name.folderCut).toBe(false);
              if (width === 480) expect(name.computerCut).toBe(true);
            }
          }
          // A theme of the host's own: the app's page wears its sidebar color.
          await page.evaluate(() =>
            document.documentElement.style.setProperty("--sidebar", "rgb(40 42 54)"),
          );
          await expect
            .poll(
              () =>
                layerPage.evaluate(() =>
                  getComputedStyle(document.documentElement).getPropertyValue("--sidebar"),
                ),
              { timeout: 10_000 },
            )
            .toBe("rgb(40 42 54)");
        });
      }),
    180_000,
  );
});
