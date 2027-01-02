// @effect-diagnostics globalTimers:off
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { tempDir } from "@usepico/kernel/testing";
import { BuiltApp, envWith, openApp } from "../test/electron.ts";
import { layerBounds, layerPageOf, rowOf, shownHomes, writeHostsFile } from "../test/hosts.ts";
import { promise } from "../test/layout-window.ts";

const id = "0a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f9";

layer(BuiltApp.layer, { excludeTestServices: true, timeout: "3 minutes" })(
  "the app's own page",
  (it) => {
    it.effect(
      "shows the name of the host, opens its menu by a press and by keys, moves by arrow keys and switches",
      () =>
        Effect.gen(function* () {
          const dir = yield* BuiltApp;
          const userData = yield* tempDir;
          const [a, b] = [yield* tempDir, yield* tempDir];
          writeHostsFile(
            userData,
            [
              { home: a, name: "Harbor", hostId: id },
              { home: b, name: "Harbor MacBook Pro/pico-dev" },
            ],
            a,
          );
          const window = yield* openApp(dir, {
            userData,
            args: ["--home", a],
            env: envWith(yield* tempDir),
          });
          yield* promise(async () => {
            await expect.poll(() => layerPageOf(window)).toBeDefined();
          });
          const page = layerPageOf(window);
          if (page === undefined) throw new Error("no app page");
          const button = page.locator("button.hosts-button");
          const poll = <A>(read: () => Promise<A> | A) => expect.poll(read, { timeout: 15_000 });
          const rows = page.getByRole("menuitemradio");
          const focused = (index: number) => () =>
            rowOf(page, [a, b][index] ?? a).evaluate((row) => row === document.activeElement);
          const expanded = () => button.getAttribute("aria-expanded");
          yield* promise(async () => {
            await poll(() => button.innerText()).toContain("Harbor");
            await poll(expanded).toBe("false");
            expect(await layerBounds(window)).toMatchObject({ x: 0, y: 0, height: 44 });
            await button.click();
            await poll(expanded).toBe("true");
            await poll(() => rows.count()).toBe(2);
            expect(await rowOf(page, a).getAttribute("aria-checked")).toBe("true");
            await poll(focused(0)).toBe(true);
            await page.keyboard.press("ArrowDown");
            await poll(focused(1)).toBe(true);
            await page.keyboard.press("Home");
            await poll(focused(0)).toBe(true);
            await page.keyboard.press("End");
            await poll(focused(1)).toBe(true);
            await page.keyboard.press("Escape");
            await poll(expanded).toBe("false");
            // A press on the button closes an open menu, and does not open it again.
            await button.click();
            await poll(expanded).toBe("true");
            await button.click();
            await poll(expanded).toBe("false");
            await new Promise((done) => setTimeout(done, 300));
            expect(await expanded()).toBe("false");
            await poll(async () => (await layerBounds(window))?.height).toBe(44);
            await button.click();
            await poll(() => rows.count()).toBe(2);
            await rowOf(page, b).click();
            await poll(() => shownHomes(window)).toEqual([b]);
            await poll(() => button.innerText()).toContain("Harbor MacBook Pro");
          });
        }),
      60_000,
    );
  },
);
