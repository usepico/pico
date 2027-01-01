import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { tempDir } from "@usepico/kernel/testing";
import { BuiltApp, envWith, openApp, shownOnLinux } from "../test/electron.ts";
import {
  openFromMenu,
  panels,
  pickSidebar,
  promise,
  settled,
  shownIn,
} from "../test/layout-window.ts";
import { pressNew, showSidebarTree, typeMessage } from "../test/new-session.ts";
import { fieldOf } from "../test/settings-fields.ts";
import { FirstParty, paletteOff, picoHomeWith, scriptOn, startDaemon } from "../test/pico.ts";
import {
  appearance,
  colorTokens,
  rootScheme,
  rgbOf,
  saveToBackground,
  token,
  tokenIs,
} from "../test/theme-window.ts";
import { panel, written } from "../test/user-plugins.ts";

// The background each theme's official base color gives, in the light and the dark appearance.
const background = {
  Default: { light: "#ffffff", dark: "#131316" },
  Arctic: { light: "#fafbfc", dark: "#1a1f2b" },
  Catppuccin: { light: "#eff1f5", dark: "#1e1e2e" },
  "Catppuccin Frappé": { light: "#eff1f5", dark: "#303446" },
  "Catppuccin Macchiato": { light: "#eff1f5", dark: "#24273a" },
  Dracula: { light: "#282a36", dark: "#282a36" },
  GitHub: { light: "#ffffff", dark: "#0d1117" },
  Gruvbox: { light: "#fbf1c7", dark: "#282828" },
  Monokai: { light: "#272822", dark: "#272822" },
  One: { light: "#fafafa", dark: "#282c34" },
  "Rosé Pine": { light: "#fffaf3", dark: "#1f1d2e" },
  Solarized: { light: "#fdf6e3", dark: "#002b36" },
  Synthwave: { light: "#fef6ff", dark: "#1a0e2e" },
  "Tokyo Night": { light: "#e1e2e7", dark: "#1a1b26" },
} as const;

const oneSided = new Set(["Dracula", "Monokai"]);

const mine = panel("mine", {
  contributes: `hooks: [Theme.on("filter", (tokens) => ({ ...tokens, primary: { light: "#00aa77", dark: "#00aa77" } }))],`,
});

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "12 minutes",
})("the theme setting in the desktop window", (it) => {
  it.effect(
    "offers the names on Default with every token as before, recolors the open window within a second of each Save in either appearance, and goes over by a plugin of the user's only for what it sets",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith(paletteOff);
        yield* written(home.home, "mine", mine);
        const daemon = yield* startDaemon(home);
        const script = yield* scriptOn(home.home);
        yield* script("pico/workspaces/create", { name: "demo", projects: [home.dir] });
        const window = yield* openApp(yield* BuiltApp, {
          userData: yield* tempDir,
          args: ["--home", home.home],
          env: envWith(yield* tempDir),
        });
        const { page } = window;
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* openFromMenu(window, 0, "me/mine/panel");
        yield* showSidebarTree(window);
        yield* pressNew(window);
        yield* typeMessage(window, "a draft the theme must not touch");
        yield* promise(() =>
          page.evaluate(() => {
            document.querySelector('[aria-label="Message"]')?.setAttribute("data-kept", "yes");
          }),
        );
        const origin = yield* promise(() => page.evaluate(() => performance.timeOrigin));
        const server = `${home.home}/data/@usepico/server/server.json`;
        const endpoint = yield* promise(() => Bun.file(server).text());

        yield* shownOnLinux(window);
        yield* openFromMenu(window, 0, "Settings");
        const field = fieldOf(page, "pico/theme-ui/theme");
        yield* promise(() => field.waitFor());
        expect(yield* promise(() => field.locator("option").allInnerTexts())).toStrictEqual(
          Object.keys(background),
        );
        expect(yield* promise(() => field.inputValue())).toBe('"Default"');
        for (const scheme of ["light", "dark"] as const) {
          yield* appearance(window, scheme);
          yield* tokenIs(window, "background", background.Default[scheme]);
          const rows = yield* colorTokens(window);
          expect(rows.length).toBeGreaterThan(30);
          expect(
            rows.filter(({ name, shown, expected }) => name !== "primary" && shown !== expected),
          ).toStrictEqual([]);
        }

        const times: Array<string> = [];
        const saveWithinASecond = (name: string, scheme: string, hex: string) =>
          Effect.gen(function* () {
            const ms = yield* saveToBackground(window, hex);
            times.push(`${name} ${scheme} ${Math.round(ms)} ms`);
            expect(ms, times.join(", ")).toBeLessThanOrEqual(1000);
          });
        const choose = (name: string) => promise(() => field.selectOption({ label: name }));
        // Every save is read within a second of the click that starts it, with primary the plugin's and background the theme's.
        for (const [name, colors] of Object.entries(background).filter(
          ([each]) => each !== "Default",
        )) {
          yield* appearance(window, "light");
          yield* choose(name);
          yield* saveWithinASecond(name, "light", colors.light);
          yield* tokenIs(window, "primary", "#00aa77");
          expect(yield* rootScheme(window)).toBe(oneSided.has(name) ? "dark" : "light dark");
          yield* appearance(window, "dark");
          yield* tokenIs(window, "background", colors.dark);
          yield* tokenIs(window, "primary", "#00aa77");
          expect(yield* rootScheme(window)).toBe(oneSided.has(name) ? "dark" : "light dark");
        }
        yield* appearance(window, "light");
        yield* choose("Default");
        yield* saveWithinASecond("Default", "light", background.Default.light);
        for (const scheme of ["light", "dark"] as const) {
          yield* appearance(window, scheme);
          const rows = yield* colorTokens(window);
          expect(
            rows.filter(({ name, shown, expected }) => name !== "primary" && shown !== expected),
          ).toStrictEqual([]);
          expect(yield* token(window, "primary")).toBe(rgbOf("#00aa77"));
        }

        expect(daemon.pid).toBeGreaterThan(0);
        expect(() => process.kill(daemon.pid, 0)).not.toThrow();
        expect(yield* promise(() => Bun.file(server).text())).toBe(endpoint);
        expect(
          yield* promise(() =>
            page.evaluate(() => ({
              kept: document.querySelectorAll("[data-kept=yes]").length,
              origin: performance.timeOrigin,
            })),
          ),
        ).toStrictEqual({ kept: 1, origin });
        expect(yield* promise(() => page.locator("[data-kept=yes]").textContent())).toBe(
          "a draft the theme must not touch",
        );
        expect((yield* panels(window)).flat().length).toBeGreaterThanOrEqual(3);
        yield* shownIn(window, 0);
      }).pipe(Effect.scoped),
    600_000,
  );

  it.effect(
    "draws Dracula and Monokai the same under a light and a dark system with the automation page open, and Solarized differently",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith(paletteOff);
        yield* startDaemon(home);
        const script = yield* scriptOn(home.home);
        yield* script("pico/workspaces/create", { name: "demo", projects: [home.dir] });
        const window = yield* openApp(yield* BuiltApp, {
          userData: yield* tempDir,
          args: ["--home", home.home],
          env: envWith(yield* tempDir),
        });
        const { page } = window;
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* shownOnLinux(window);
        yield* promise(() => page.setViewportSize({ width: 1000, height: 700 }));
        yield* pickSidebar(window, "Automations");
        yield* promise(() => page.getByRole("navigation", { name: "Automations" }).waitFor());
        const shot = (scheme: "light" | "dark") =>
          Effect.gen(function* () {
            yield* appearance(window, scheme);
            yield* promise(() => page.waitForTimeout(600));
            return yield* promise(() => page.screenshot());
          });
        const saveAs = (name: string) =>
          Effect.gen(function* () {
            yield* script("pico/settings/save", {
              set: { "pico/theme-ui/theme": name },
              reset: [],
            });
            yield* promise(() => page.waitForTimeout(800));
          });
        for (const name of oneSided) {
          yield* saveAs(name);
          const [light, dark] = [yield* shot("light"), yield* shot("dark")];
          expect(light.equals(dark), name).toBe(true);
        }
        yield* saveAs("Solarized");
        const [solarizedLight, solarizedDark] = [yield* shot("light"), yield* shot("dark")];
        expect(solarizedLight.equals(solarizedDark)).toBe(false);
      }).pipe(Effect.scoped),
    300_000,
  );
});
