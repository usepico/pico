import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { tempDir } from "@usepico/kernel/testing";
import { BuiltApp, envWith, openApp, type Window } from "../test/electron.ts";
import { click, openFromMenu, panels, promise, settled, shownIn } from "../test/layout-window.ts";
import { newPage, pressNew, showSidebarTree, typeMessage } from "../test/new-session.ts";
import { FirstParty, paletteOff, picoHomeWith, scriptOn, startDaemon } from "../test/pico.ts";
import { acmeTheme, themeSetting } from "../test/theme-plugin.ts";
import { panel, written } from "../test/user-plugins.ts";

const appearance = ({ app, page }: Window, scheme: "light" | "dark") =>
  promise(async () => {
    await page.emulateMedia({ colorScheme: null });
    await app.evaluate(({ nativeTheme }, source) => {
      nativeTheme.themeSource = source;
    }, scheme);
  });

// How getComputedStyle answers a color given as #rrggbb.
const rgbOf = (hex: string) =>
  `rgb(${[1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16)).join(", ")})`;

const token = ({ page }: Window, name: string) =>
  promise(() =>
    page.evaluate(
      (property) => getComputedStyle(document.documentElement).getPropertyValue(property),
      `--${name}`,
    ),
  );

// Waits up to a second, as a person would, for the token to read as the color.
const tokenIs = (window: Window, name: string, hex: string) =>
  settled(token(window, name), (shown) => shown === rgbOf(hex), "1 second");

// The theme plugin's Stream of Theme handlers at stage extend, and a plugin of the user's with a list of
// handlers at filter that sets only primary.
const mine = panel("mine", {
  contributes: `hooks: [Theme.on("filter", (tokens) => ({ ...tokens, primary: { light: "#123456", dark: "#123456" } }))],`,
});

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.hooked), {
  excludeTestServices: true,
  timeout: "12 minutes",
})("a plugin whose handlers are a Stream, in the desktop window", (it) => {
  it.effect(
    "recolors the window as soon as its setting is saved, in either appearance and back, under a plugin with a list of handlers, and keeps the typed message, the tabs and their state",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith(paletteOff);
        yield* written(home.home, "theme", acmeTheme);
        yield* written(home.home, "mine", mine);
        const daemon = yield* startDaemon(home);
        expect(
          daemon.report.split("\n").filter((line) => /^@(acme\/theme|me\/mine) /u.test(line)),
        ).toStrictEqual([
          expect.stringMatching(/^@acme\/theme +acme\/theme +on$/u),
          expect.stringMatching(/^@me\/mine +me\/mine +on$/u),
        ]);
        const script = yield* scriptOn(home.home);
        yield* script("pico/workspaces/create", { name: "demo", projects: [home.dir] });
        const window = yield* openApp(yield* BuiltApp, {
          userData: yield* tempDir,
          args: ["--home", home.home],
          env: envWith(yield* tempDir),
        });
        yield* settled(panels(window), (shown) => shown.length === 1);

        yield* openFromMenu(window, 0, "me/mine/panel");
        const tab = yield* shownIn(window, 0);
        yield* click(tab, "Ask");
        yield* promise(() => tab.getByText("asked 1").waitFor({ timeout: 5_000 }));
        yield* showSidebarTree(window);
        yield* pressNew(window);
        yield* typeMessage(window, "a draft the theme must not touch");
        const marked = yield* promise(() =>
          window.page.evaluate(() => {
            const kept = [
              document.querySelector('section[aria-label="mine"]'),
              document.querySelector('section[aria-label="New session"]'),
              document.querySelector('[aria-label="Message"]'),
            ];
            kept.forEach((element) => element?.setAttribute("data-kept", "yes"));
            return {
              kept: kept.filter((element) => element !== null).length,
              origin: performance.timeOrigin,
            };
          }),
        );
        expect(marked.kept).toBe(3);

        const save = (name: string) =>
          script("pico/settings/save", { set: { [themeSetting]: name }, reset: [] });
        const background = {
          Default: { light: "#ffffff", dark: "#131316" },
          Solarized: { light: "#fdf6e3", dark: "#002b36" },
        } as const;
        // Each save is read within a second in the appearance the window is in, with primary the user's
        // plugin sets and background the saved theme's.
        yield* appearance(window, "dark");
        yield* tokenIs(window, "background", background.Default.dark);
        yield* appearance(window, "light");
        yield* tokenIs(window, "background", background.Default.light);
        yield* tokenIs(window, "primary", "#123456");
        yield* save("Solarized");
        yield* tokenIs(window, "background", background.Solarized.light);
        yield* tokenIs(window, "primary", "#123456");
        yield* appearance(window, "dark");
        yield* tokenIs(window, "background", background.Solarized.dark);
        yield* save("Default");
        yield* tokenIs(window, "background", background.Default.dark);
        yield* appearance(window, "light");
        yield* tokenIs(window, "background", background.Default.light);
        yield* tokenIs(window, "primary", "#123456");

        const after = yield* promise(() =>
          window.page.evaluate(() => ({
            kept: document.querySelectorAll("[data-kept=yes]").length,
            origin: performance.timeOrigin,
          })),
        );
        expect(after).toStrictEqual({ kept: 3, origin: marked.origin });
        expect(yield* promise(() => newPage(window).field.innerText())).toBe(
          "a draft the theme must not touch",
        );
        // The tab of the user's plugin is behind the new session's, so its text is there but hidden.
        expect(
          yield* promise(() =>
            window.page.locator('section[aria-label="mine"]').getByText("asked 1").count(),
          ),
        ).toBe(1);
      }).pipe(Effect.scoped),
    600_000,
  );

  it.effect(
    "gives a theme with one background color the color-scheme of that color's lightness in any notation the browser takes, and the system's again with another theme",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith(paletteOff);
        yield* written(home.home, "theme", acmeTheme);
        yield* startDaemon(home);
        const script = yield* scriptOn(home.home);
        const window = yield* openApp(yield* BuiltApp, {
          userData: yield* tempDir,
          args: ["--home", home.home],
          env: envWith(yield* tempDir),
        });
        yield* settled(panels(window), (shown) => shown.length === 1);
        const save = (name: string) =>
          script("pico/settings/save", { set: { [themeSetting]: name }, reset: [] });
        const scheme = () =>
          promise(() =>
            window.page.evaluate(() => getComputedStyle(document.documentElement).colorScheme),
          );
        const isScheme = (expected: string) =>
          settled(scheme(), (shown) => shown === expected, "1 second");
        yield* appearance(window, "light");
        yield* isScheme("light dark");
        yield* save("Night");
        yield* isScheme("dark");
        yield* save("Default");
        yield* isScheme("light dark");
        yield* appearance(window, "dark");
        yield* save("Paper");
        yield* isScheme("light");
        yield* save("Solarized");
        yield* isScheme("light dark");
      }).pipe(Effect.scoped),
    600_000,
  );
});
