import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { tempDir } from "@usepico/kernel/testing";
import { BuiltApp } from "../test/electron.ts";
import { layerBounds, layerPageOf, savedHosts } from "../test/hosts.ts";
import { launch, promise } from "../test/layout-window.ts";
import { FirstParty, picoHomeWith, startDaemon } from "../test/pico.ts";

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.hooked), {
  excludeTestServices: true,
  timeout: "3 minutes",
})("a page of pico beside the app's own page", (it) => {
  it.effect(
    "gets the room for the name before its first frame, leaves the strip to itself, and lends its colors as numbers that follow the theme",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith();
        yield* startDaemon(home);
        const userData = yield* tempDir;
        const window = yield* launch(home.home, userData);
        const { page } = window;
        yield* promise(async () => {
          await page.locator(".pico-bar").waitFor();
          await expect.poll(() => layerPageOf(window), { timeout: 20_000 }).toBeDefined();
          const layerPage = layerPageOf(window);
          if (layerPage === undefined) throw new Error("no app page");
          const button = layerPage.locator("button.hosts-button");
          await expect.poll(() => button.innerText(), { timeout: 20_000 }).not.toBe("");
          const box = await button.boundingBox();
          if (box === null) throw new Error("no button");
          // The page reads the room the app measured, and its strip starts after the name.
          const room = await page.evaluate(() =>
            getComputedStyle(document.documentElement).getPropertyValue("--pico-room-start"),
          );
          expect(room).toBe(`${Math.ceil(box.width + 8)}px`);
          const toggle = await page.locator(".pico-sidebar-toggle").boundingBox();
          expect((toggle?.x ?? 0) >= box.x + box.width).toBe(true);
          const bounds = await layerBounds(window);
          expect(bounds).toMatchObject({ x: 0, y: 0, height: 44 });
          expect(bounds?.width).toBe(Math.ceil(box.x + box.width + 8));
          // The page leaves room, so it keeps the whole window.
          expect(
            await window.app.evaluate(
              ({ BaseWindow }) =>
                BaseWindow.getAllWindows()[0]?.contentView.children[0]?.getBounds().y,
            ),
          ).toBe(0);
          // Its pico says who it is to the app's page, which saves the id, and the icon stops being the blank one.
          await expect
            .poll(() => savedHosts(userData).hosts[0]?.hostId, { timeout: 20_000 })
            .toMatch(/^[0-9a-f]{64}$/u);
          await expect
            .poll(() => button.locator("svg.host-mark").getAttribute("style"), {
              timeout: 10_000,
            })
            .toContain("oklch");
          // The app's page wears the page's own sidebar color, as three numbers.
          const sidebar = () =>
            layerPage.evaluate(() =>
              getComputedStyle(document.documentElement).getPropertyValue("--sidebar"),
            );
          // A style sheet of the test wins over what the page sets on its root, whenever it sets it.
          const theme = (css: string) =>
            page.evaluate((text) => {
              let style = document.getElementById("probe-theme");
              if (style === null) {
                style = document.createElement("style");
                style.id = "probe-theme";
                document.head.append(style);
              }
              style.textContent = text;
            }, css);
          await theme(":root { --sidebar: rgb(1 2 3) !important; }");
          await expect.poll(sidebar, { timeout: 10_000 }).toBe("rgb(1 2 3)");
          // The page's appearance changes what its light-dark colors are, and the app's page follows.
          await theme(
            ":root { --sidebar: light-dark(rgb(200 201 202), rgb(10 11 12)) !important; color-scheme: light !important; }",
          );
          await expect.poll(sidebar, { timeout: 10_000 }).toBe("rgb(200 201 202)");
          await theme(
            ":root { --sidebar: light-dark(rgb(200 201 202), rgb(10 11 12)) !important; color-scheme: dark !important; }",
          );
          await expect.poll(sidebar, { timeout: 10_000 }).toBe("rgb(10 11 12)");
        });
      }),
    120_000,
  );
});
