// @effect-diagnostics nodeBuiltinImport:off
import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { tempDir } from "@usepico/kernel/testing";
import { BuiltApp, envWith, openApp, quit } from "../test/electron.ts";
import { layerPageOf, shownHomes, writeHostsFile } from "../test/hosts.ts";
import { promise } from "../test/layout-window.ts";

layer(BuiltApp.layer, { excludeTestServices: true, timeout: "3 minutes" })(
  "the file of hosts that cannot be used",
  (it) => {
    it.effect(
      "says that it cannot be read, with its path, opens the window on the home it was started for, and leaves its bytes as they were",
      () =>
        Effect.gen(function* () {
          const dir = yield* BuiltApp;
          const userData = yield* tempDir;
          const home = yield* tempDir;
          writeFileSync(`${userData}/hosts.json`, "{");
          const window = yield* openApp(dir, {
            userData,
            args: ["--home", home],
            env: envWith(yield* tempDir),
          });
          yield* promise(async () => {
            await expect.poll(() => layerPageOf(window), { timeout: 20_000 }).toBeDefined();
            const page = layerPageOf(window);
            if (page === undefined) throw new Error("no app page");
            const button = page.locator("button.hosts-button");
            await expect
              .poll(() => button.innerText(), { timeout: 20_000 })
              .toContain("Hosts unreadable");
            // The menu opens by itself once, and holds the whole line.
            await expect
              .poll(() => button.getAttribute("aria-expanded"), { timeout: 10_000 })
              .toBe("true");
            const line = await page.locator(".pico-menu-problem").innerText();
            expect(line).toMatch(
              /^pico could not read its hosts from .*hosts\.json: the file is damaged\. Fix or delete it, then open pico again\.$/u,
            );
            await expect.poll(() => shownHomes(window), { timeout: 20_000 }).toEqual([home]);
          });
          yield* quit(window);
          expect(readFileSync(`${userData}/hosts.json`, "utf8")).toBe("{");
        }),
      60_000,
    );

    it.effect(
      "switches all the same when it cannot be written, and says so with its path on the button and at the foot of the menu",
      () =>
        Effect.gen(function* () {
          const dir = yield* BuiltApp;
          const userData = yield* tempDir;
          const [a, b] = [yield* tempDir, yield* tempDir];
          writeHostsFile(
            userData,
            [
              { home: a, name: "Harbor" },
              { home: b, name: "Harbor/pico-dev" },
            ],
            a,
          );
          chmodSync(`${userData}/hosts.json`, 0o444);
          const window = yield* openApp(dir, {
            userData,
            args: ["--home", a],
            env: envWith(yield* tempDir),
          });
          yield* promise(async () => {
            await expect.poll(() => layerPageOf(window), { timeout: 20_000 }).toBeDefined();
            const page = layerPageOf(window);
            if (page === undefined) throw new Error("no app page");
            const button = page.locator("button.hosts-button");
            await expect.poll(() => button.innerText(), { timeout: 20_000 }).toContain("Harbor");
            await button.click();
            await page.getByRole("menuitemradio").nth(1).click();
            await expect.poll(() => shownHomes(window), { timeout: 20_000 }).toEqual([b]);
            await expect
              .poll(() => button.getAttribute("aria-label"), { timeout: 10_000 })
              .toBe("Harbor/pico-dev, the hosts could not be saved");
            await button.click();
            await expect(page.locator(".pico-menu-problem").innerText()).resolves.toMatch(
              /^pico could not save its hosts to .*hosts\.json: permission denied\.$/u,
            );
          });
        }),
      60_000,
    );
  },
);
