import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { tempDir } from "@usepico/kernel/testing";
import { BuiltApp, envWith, openApp, pixelOf, shownOnLinux } from "../test/electron.ts";
import {
  chosen,
  openFromMenu,
  onlyPanel,
  panels,
  promise,
  resize,
  settled,
  tabIn,
} from "../test/layout-window.ts";
import { FirstParty, paletteOff, picoHomeWith, startDaemon } from "../test/pico.ts";

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "3 minutes",
})("the mark of the Settings and Plugins tabs of the desktop window", (it) => {
  it.effect(
    "is a dot in the place of the close button that leaves the name and the width of the tab where they are, gives way to the close button under the pointer, and is whole on a tab too narrow for its name",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith(paletteOff);
        yield* startDaemon(home);
        const window = yield* openApp(yield* BuiltApp, {
          userData: yield* tempDir,
          args: ["--home", home.home],
          env: envWith(yield* tempDir),
        });
        const { page } = window;
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* openFromMenu(window, "Settings");
        yield* openFromMenu(window, "Plugins");
        const settings = page.locator(".dv-tab").filter({ hasText: "Settings" });
        const plugins = page.locator(".dv-tab").filter({ hasText: "Plugins" });
        const geometry = () =>
          settings.evaluate((tab) => {
            const box = (each: Element | null) => each?.getBoundingClientRect();
            const name = box(tab.querySelector(".dv-default-tab-content"));
            const wrapper = box(tab);
            return { nameLeft: name?.left, nameWidth: name?.width, tabWidth: wrapper?.width };
          });
        const dotOf = (each: typeof settings) => () =>
          each.evaluate((tab) => {
            const action = tab.querySelector(".dv-default-tab-action");
            if (action === null) return undefined;
            const after = getComputedStyle(action, "::after");
            const cross = action.querySelector(".pico-icon");
            return {
              dotShown: after.display !== "none" && after.content !== "none",
              dotSize: [after.width, after.height],
              dotColor: after.borderTopColor === getComputedStyle(tab).color,
              cross:
                cross === null
                  ? undefined
                  : getComputedStyle(cross).display === "none" ||
                      getComputedStyle(cross).visibility !== "visible"
                    ? 0
                    : Number(getComputedStyle(action).opacity) *
                      Number(getComputedStyle(cross).opacity),
            };
          });
        const dot = dotOf(settings);

        yield* promise(() => page.mouse.move(600, 500));
        const before = yield* promise(geometry);
        expect(yield* settled(promise(dot), (shown) => shown?.cross === 0)).toMatchObject({
          dotShown: false,
        });

        const field = page.locator('[data-field="pico/retention/executionsDays"]');
        yield* settled(
          promise(() => tabIn(window, "Settings").click()),
          () => true,
        );
        yield* promise(() => field.fill("45"));
        const marked = tabIn(window, "Settings, unsaved changes");
        yield* promise(() => marked.waitFor());
        yield* promise(() => page.mouse.move(600, 500));
        const after = yield* promise(geometry);
        expect(after).toStrictEqual(before);
        expect(yield* settled(promise(dot), (shown) => shown?.cross === 0)).toStrictEqual({
          dotShown: true,
          dotSize: ["8px", "8px"],
          dotColor: true,
          cross: 0,
        });
        expect(yield* promise(() => plugins.getAttribute("aria-label"))).toBe("Plugins");
        expect(
          yield* promise(() => settings.locator(".dv-default-tab-content").textContent()),
        ).toBe("Settings");

        yield* promise(() => settings.hover());
        expect(yield* settled(promise(dot), (shown) => shown?.cross === 1)).toMatchObject({
          dotShown: false,
        });
        yield* promise(() => page.mouse.move(600, 500));
        expect(yield* promise(dot)).toMatchObject({ dotShown: true, cross: 0 });
        yield* promise(() => plugins.click());
        yield* promise(() => page.mouse.move(600, 500));
        expect(
          yield* promise(() =>
            settings.evaluate((tab) => {
              const action = tab.querySelector(".dv-default-tab-action");
              return action === null ? undefined : getComputedStyle(action).visibility;
            }),
          ),
        ).toBe("visible");
        expect(yield* settled(promise(dot), (shown) => shown?.cross === 0)).toMatchObject({
          dotShown: true,
        });
        yield* settled(promise(dotOf(plugins)), (shown) => shown?.cross === 0);
        yield* promise(() => settings.click());
        yield* promise(() => onlyPanel(window).getByRole("button", { name: "Open a tab" }).click());
        yield* promise(() => chosen(window, "Plugins").waitFor());
        const entries = yield* promise(() =>
          page.getByRole("option").or(page.getByRole("menuitem")).allInnerTexts(),
        );
        expect(entries).toEqual(expect.arrayContaining(["Settings", "Plugins"]));
        yield* promise(() => page.keyboard.press("Escape"));
        yield* promise(() => page.reload());
        yield* promise(() => tabIn(window, "Settings, unsaved changes").waitFor());
        expect(
          yield* promise(() => page.locator('[role="tab"][aria-label="Plugins"]').count()),
        ).toBe(1);

        yield* promise(() =>
          settings.evaluate((tab) => {
            tab.style.maxWidth = "60px";
          }),
        );
        const narrow = yield* promise(() =>
          settings.evaluate((tab) => {
            const wrapper = tab.getBoundingClientRect();
            const action = tab.querySelector(".dv-default-tab-action")?.getBoundingClientRect();
            const name = tab.querySelector(".dv-default-tab-content");
            return {
              inside:
                action !== undefined &&
                action.left >= wrapper.left &&
                action.right <= wrapper.right,
              cut: name !== null && name.scrollWidth > name.clientWidth,
            };
          }),
        );
        expect(narrow).toStrictEqual({ inside: true, cut: true });
        yield* promise(() =>
          settings.evaluate((tab) => {
            tab.style.maxWidth = "";
          }),
        );

        yield* promise(() =>
          page
            .locator("[data-settings-ui]")
            .filter({ has: page.locator('[data-field="pico/retention/executionsDays"]') })
            .click({ position: { x: 4, y: 200 } }),
        );
        yield* promise(() =>
          page.evaluate(() => {
            const w = window as unknown as { painted: number[] };
            w.painted = [];
            new MutationObserver(() => {
              const tab = document.querySelector('.dv-tab[aria-label^="Settings"]');
              if (tab?.matches("[data-unsaved]") || tab?.querySelector("[data-unsaved]")) return;
              const action = tab?.querySelector(".dv-default-tab-action");
              const cross = action?.querySelector(".pico-icon");
              if (!action || !cross) return;
              const [a, c] = [getComputedStyle(action), getComputedStyle(cross)];
              w.painted.push(
                c.display === "none" || c.visibility !== "visible"
                  ? 0
                  : Number(a.opacity) * Number(c.opacity),
              );
            }).observe(document.body, {
              subtree: true,
              attributes: true,
              attributeFilter: ["data-unsaved"],
            });
          }),
        );
        yield* promise(() => page.keyboard.press("Meta+S"));
        yield* promise(() => tabIn(window, "Settings").waitFor());
        const painted = yield* promise(() =>
          page.evaluate(() => (window as unknown as { painted: number[] }).painted),
        );
        expect(painted).toHaveLength(1);
        expect(painted).toStrictEqual([0]);
        expect(
          yield* promise(() => page.getByRole("tab", { name: /unsaved changes/u }).count()),
        ).toBe(0);

        yield* promise(() => field.fill("46"));
        yield* promise(() => marked.waitFor());
        yield* promise(() => settings.hover());
        yield* promise(() => settings.getByRole("button", { name: /^Close/u }).click());
        yield* settled(
          promise(() => page.getByRole("tab", { name: /^Settings/u }).count()),
          (n) => n === 0,
        );

        yield* openFromMenu(window, "Phones");
        const phones = tabIn(window, "Phones");
        yield* promise(() => phones.hover());
        yield* settled(
          promise(() =>
            phones.locator(".pico-icon").evaluate((cross) => getComputedStyle(cross).opacity),
          ),
          (opacity) => opacity === "1",
        );
        yield* promise(() => phones.getByRole("button", { name: /^Close/u }).click());
        yield* settled(
          promise(() => page.getByRole("tab", { name: "Phones", exact: true }).count()),
          (n) => n === 0,
        );
      }).pipe(Effect.scoped),
    180_000,
  );
  it.effect(
    "shows a dot in the list of the tabs that do not fit for a tab with unsaved changes, and none for a tab without",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith("");
        yield* startDaemon(home);
        const window = yield* openApp(yield* BuiltApp, {
          userData: yield* tempDir,
          args: ["--home", home.home],
          env: envWith(yield* tempDir),
        });
        const { page } = window;
        yield* settled(panels(window), (shown) => shown.length === 1);
        for (const name of ["Plugins", "Phones", "Automations", "Sessions", "Settings"])
          yield* openFromMenu(window, name);
        yield* promise(() => tabIn(window, "Settings").click());
        yield* promise(() =>
          page.locator('[data-field="pico/retention/executionsDays"]').fill("45"),
        );
        yield* promise(() => tabIn(window, "Settings, unsaved changes").waitFor());
        yield* promise(() => tabIn(window, "Plugins").click());
        yield* resize(window, 200, 800);
        yield* promise(() => page.locator(".dv-tabs-overflow-dropdown-default").click());
        const rows = page.locator(".dv-tabs-overflow-container .dv-tab");
        const dotOf = (name: string) =>
          rows
            .filter({ hasText: name })
            .locator(".dv-default-tab-action")
            .evaluate((action) => {
              const after = getComputedStyle(action, "::after");
              return after.display !== "none" && after.content !== "none";
            });
        expect(yield* promise(() => dotOf("Settings"))).toBe(true);
        expect(yield* promise(() => dotOf("Automations"))).toBe(false);
        yield* promise(() =>
          page.locator("[data-bar] button").filter({ hasText: "Save" }).dispatchEvent("click"),
        );
        // #722: Electron 45.8.2 crashes the page when a style is read while the save is still being shown.
        yield* promise(() =>
          page.locator('.dv-tab[aria-label="Settings"]').waitFor({ state: "attached" }),
        );
        yield* settled(
          promise(() => dotOf("Settings")),
          (shown) => !shown,
        );
      }).pipe(Effect.scoped),
    180_000,
  );
  it.effect(
    "paints the dot of a tab with unsaved changes in the text color of the tab under forced colors",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith("");
        yield* startDaemon(home);
        const window = yield* openApp(yield* BuiltApp, {
          userData: yield* tempDir,
          args: ["--home", home.home],
          env: envWith(yield* tempDir),
        });
        yield* shownOnLinux(window);
        const { page } = window;
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* openFromMenu(window, "Settings");
        yield* promise(() =>
          page.locator('[data-field="pico/retention/executionsDays"]').fill("45"),
        );
        yield* promise(() => tabIn(window, "Settings, unsaved changes").waitFor());
        yield* promise(() => page.emulateMedia({ forcedColors: "active", colorScheme: "dark" }));
        yield* promise(() => page.mouse.move(600, 500));
        const tab = page.locator(".dv-tab").filter({ hasText: "Settings" });
        const text = yield* promise(() => tab.evaluate((each) => getComputedStyle(each).color));
        const at = yield* promise(() =>
          tab.locator(".dv-default-tab-action").evaluate((action) => {
            const box = action.getBoundingClientRect();
            return {
              x: Math.floor(box.left + box.width / 2),
              y: Math.floor(box.top + box.height / 2),
            };
          }),
        );
        const shot = yield* promise(() =>
          page.screenshot({ clip: { x: at.x, y: at.y, width: 1, height: 1 }, scale: "css" }),
        );
        const [r, g, b] = pixelOf(shot);
        expect(`rgb(${r}, ${g}, ${b})`).toBe(text);
      }).pipe(Effect.scoped),
    180_000,
  );
});
