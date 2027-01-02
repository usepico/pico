import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { Locator } from "playwright";
import { tempDir } from "@usepico/kernel/testing";
import { Theme } from "@usepico/ui/client";
import { makeDirectory, readFile, writeFile } from "@usepico/ui-page/testing";
import { BuiltApp, envWith, openApp, type Window } from "../test/electron.ts";
import {
  openFromMenu,
  openFromTree,
  panels,
  promise,
  settled,
  statusOf,
  tabIn,
} from "../test/layout-window.ts";
import { FirstParty, picoHomeWith, replyTo, scriptOn, startDaemon } from "../test/pico.ts";
import { panelWith } from "../test/panel-with.ts";

const model = { provider: "anthropic", model: "claude-fable-5" };
const s1 = "01KDVDNA006WS0A7AS7VS1T4S1";
const s2 = "01KDVDNA006WS0A7AS7VS1T4S2";

const enabled = (name: string, on: boolean) => `[plugins."${name}"]\nenabled = ${on}\n`;

// A home whose workspace demo holds s1, with one message the model answered, and pico.toml's extra
// tables.
const demoHome = (extraToml = "") =>
  Effect.gen(function* () {
    const home = yield* picoHomeWith(enabled("@usepico/palette-ui", false) + extraToml);
    const daemon = yield* startDaemon(home);
    const script = yield* scriptOn(home.home);
    const project = `${home.dir}/demo`;
    yield* makeDirectory(project);
    const { id } = (yield* script("pico/workspaces/create", {
      name: "demo",
      projects: [project],
    })) as { readonly id: string };
    yield* script("pico/loop/create", { id: s1, cwd: project, model });
    yield* script("pico/workspaces/open", { workspace: id, session: s1 });
    // A second row, so that one is neither the current one nor hovered.
    yield* script("pico/loop/create", { id: s2, cwd: project, model });
    yield* script("pico/workspaces/open", { workspace: id, session: s2 });
    yield* script("pico/loop/send", {
      session: s1,
      id: "01KDVDNAZ9GMVY4WD7SY5WX001",
      text: "first",
    });
    return { home, daemon };
  });

const launch = (home: string) =>
  Effect.gen(function* () {
    return yield* openApp(yield* BuiltApp, {
      userData: yield* tempDir,
      args: ["--home", home],
      env: envWith(yield* tempDir),
    });
  });

// Playwright emulates a light appearance until told not to, which would hide the system's.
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

const tokenIs = (window: Window, name: string, value: string) =>
  settled(token(window, name), (shown) => shown === value);

const computed = (target: Locator, property: string) =>
  promise(() =>
    target.evaluate((element, name) => getComputedStyle(element).getPropertyValue(name), property),
  );

// The color the browser computes for a CSS color expression of the page's tokens, such as a mix of two of them.
const computedOf = ({ page }: Window, expression: string) =>
  promise(() =>
    page.evaluate((value) => {
      const probe = document.createElement("div");
      probe.style.backgroundColor = value;
      document.body.append(probe);
      const color = getComputedStyle(probe).backgroundColor;
      probe.remove();
      return color;
    }, expression),
  );

const bubbleMix = "color-mix(in oklab, var(--primary) 11%, var(--background))";
const hoverMix = "color-mix(in oklab, var(--foreground) 5%, transparent)";

const consoleOf = ({ page }: Window) =>
  Effect.sync(() => {
    const messages: Array<string> = [];
    page.on("console", (message) => messages.push(message.text()));
    return messages;
  });

// Opens the tree from the + menu and s1's conversation beside it.
const openS1 = (window: Window) =>
  Effect.gen(function* () {
    yield* settled(panels(window), (shown) => shown.length === 1);
    yield* openFromTree(window, s1);
    yield* promise(() =>
      window.page
        .locator(`section[aria-label="Session ${s1}"]`)
        .getByText(replyTo("first"))
        .waitFor({ timeout: 5_000 }),
    );
  });

const defaults = Theme.defaults;

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "3 minutes",
})("the theme and the plugins' stylesheets in the desktop window", (it) => {
  it.effect(
    "follows the system appearance with pico/ui's default tokens, on the canvas, a Panel, the user's message and the session tree",
    () =>
      Effect.gen(function* () {
        const { home } = yield* demoHome();
        const window = yield* launch(home.home);
        yield* appearance(window, "light");
        yield* openS1(window);
        const bubble = window.page.getByTestId("conversation-ui/user-bubble");
        const other = window.page.locator(`[data-session="${s2}"]`);
        const session = window.page
          .getByTestId("workspaces-ui/session-row")
          .filter({ has: other })
          .getByRole("button", { name: "New session", exact: true });

        for (const scheme of ["light", "dark"] as const) {
          yield* appearance(window, scheme);
          yield* tokenIs(window, "background", rgbOf(defaults["background"]?.[scheme] ?? ""));
          expect(yield* computed(window.page.locator("body"), "background-color")).toBe(
            rgbOf(defaults["sidebar"]?.[scheme] ?? ""),
          );
          expect(yield* computed(panelWith(window, "Sessions"), "background-color")).toBe(
            rgbOf(defaults["background"]?.[scheme] ?? ""),
          );
          expect(yield* token(window, "card")).toBe(rgbOf(defaults["card"]?.[scheme] ?? ""));
          expect(yield* computed(bubble, "background-color")).toBe(
            yield* computedOf(window, bubbleMix),
          );
          yield* promise(() => session.hover());
          // The row's color moves to the hover tint over a moment.
          const hovered = yield* computedOf(window, hoverMix);
          yield* settled(computed(session, "background-color"), (color) => color === hovered);
          expect(yield* computed(session, "background-color")).toBe(hovered);
          yield* promise(() => window.page.mouse.move(0, 0));
        }
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "applies the card color and the token of acme/solarized-ui, skips the handler of acme/token-thief-ui that adds --glow with a warning naming it, and brings back the default card once acme/solarized-ui is off and pico restarts",
    () =>
      Effect.gen(function* () {
        const toml = [
          enabled("@acme/solarized-ui", true),
          enabled("@acme/token-thief-ui", true),
        ].join("");
        const { home, daemon } = yield* demoHome(toml);
        const window = yield* launch(home.home);
        const messages = yield* consoleOf(window);
        yield* appearance(window, "light");
        yield* openS1(window);
        yield* tokenIs(window, "card", rgbOf("#eee8d5"));
        const panelColor = () => computed(panelWith(window, "Sessions"), "background-color");
        expect(yield* panelColor()).toBe(rgbOf("#fdf6e3"));
        expect(
          yield* computed(
            window.page.getByTestId("conversation-ui/user-bubble"),
            "background-color",
          ),
        ).toBe(yield* computedOf(window, bubbleMix));
        expect(
          yield* computed(window.page.getByTestId("composer-ui/form"), "background-color"),
        ).toBe(rgbOf("#eee8d5"));
        expect(yield* token(window, "acme-solarized-ui-glow")).toBe("light-dark(#b58900, #cb4b16)");
        expect(yield* token(window, "glow")).toBe("");
        expect(
          messages.filter((message) => message.includes("the pico/ui/theme handler of")),
        ).toStrictEqual([
          expect.stringContaining(
            "the pico/ui/theme handler of acme/token-thief-ui failed; the hook goes on without it: it added the token --glow, which is outside --acme-token-thief-ui-",
          ),
        ]);
        yield* appearance(window, "dark");
        yield* tokenIs(window, "card", rgbOf("#073642"));
        expect(yield* panelColor()).toBe(rgbOf("#002b36"));

        yield* daemon.stop;
        yield* settled(statusOf(window), (status) => status === "Disconnected");
        const file = `${home.home}/user/pico.toml`;
        yield* writeFile(
          file,
          (yield* readFile(file)).replace(
            enabled("@acme/solarized-ui", true),
            enabled("@acme/solarized-ui", false),
          ),
        );
        const opened = window.page.waitForEvent("load");
        yield* startDaemon(home);
        yield* promise(() => opened);
        yield* settled(
          token(window, "card"),
          (card) => card === rgbOf(defaults["card"]?.dark ?? ""),
        );
        expect(yield* panelColor()).toBe(rgbOf(defaults["background"]?.dark ?? ""));
        expect(yield* token(window, "acme-solarized-ui-glow")).toBe("");
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "keeps pico/ui's default of a token that acme/bare-ui's handler leaves out, in the dark appearance as in the light",
    () =>
      Effect.gen(function* () {
        const { home } = yield* demoHome(enabled("@acme/bare-ui", true));
        const window = yield* launch(home.home);
        yield* appearance(window, "dark");
        yield* tokenIs(window, "acme-bare-ui-ran", "yes");
        expect(yield* token(window, "card")).toBe(rgbOf(defaults["card"]?.dark ?? ""));
        yield* appearance(window, "light");
        yield* tokenIs(window, "card", rgbOf(defaults["card"]?.light ?? ""));
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "puts each plugin's CSS in a <style> named for it, with its classes scoped so that the .title of acme/swatch-a-ui and of acme/swatch-b-ui each keep their own color, and applies :hover",
    () =>
      Effect.gen(function* () {
        const toml = [enabled("@acme/swatch-a-ui", true), enabled("@acme/swatch-b-ui", true)].join(
          "",
        );
        const { home } = yield* demoHome(toml);
        const window = yield* launch(home.home);
        yield* appearance(window, "light");
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* openFromMenu(window, "acme/swatch-a-ui/swatch");
        yield* openFromMenu(window, "acme/swatch-b-ui/swatch");
        yield* settled(panels(window), (shown) => shown[0]?.length === 2);
        expect(
          yield* promise(() =>
            window.page.evaluate(() =>
              [...document.head.querySelectorAll('style[data-plugin^="acme/"]')].map((style) =>
                style.getAttribute("data-plugin"),
              ),
            ),
          ),
        ).toStrictEqual(["acme/swatch-a-ui", "acme/swatch-b-ui"]);

        const a = '[aria-label="Swatch A"]';
        const b = '[aria-label="Swatch B"]';
        const classOf = (selector: string) =>
          promise(() => window.page.locator(selector).getAttribute("class"));
        expect(yield* classOf(a)).toMatch(/^acme_swatch-a-ui__[0-9a-f]{16}_row$/u);
        expect(yield* classOf(`${a} > p`)).not.toBe(yield* classOf(`${b} > p`));
        expect(yield* computed(window.page.locator(`${a} > p`), "color")).toBe(
          rgbOf(defaults["primary"]?.light ?? ""),
        );
        expect(yield* computed(window.page.locator(`${b} > p`), "color")).toBe(
          rgbOf(defaults["destructive"]?.light ?? ""),
        );

        yield* promise(() => tabIn(window, "acme/swatch-a-ui/swatch").click());
        expect(yield* computed(window.page.locator(a), "background-color")).toBe(
          "rgba(0, 0, 0, 0)",
        );
        yield* promise(() => window.page.locator(a).hover());
        expect(yield* computed(window.page.locator(a), "background-color")).toBe(
          rgbOf(defaults["muted"]?.light ?? ""),
        );
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "shows what the + menu says about a replaced Feature in the muted color and why a plugin is broken in the destructive one",
    () =>
      Effect.gen(function* () {
        const toml = [enabled("@acme/bubbles-ui", true), enabled("@acme/bad-ui", true)].join("");
        const { home } = yield* demoHome(toml);
        const window = yield* launch(home.home);
        yield* appearance(window, "light");
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* promise(() => window.page.getByRole("button", { name: "Open a tab" }).click());
        yield* promise(() => window.page.getByRole("menuitem", { name: "New session" }).waitFor());
        expect(
          yield* computed(
            window.page.getByTestId("ui-page/menu").locator(".pico-menu-notice"),
            "color",
          ),
        ).toBe(rgbOf(defaults["muted-foreground"]?.light ?? ""));
        expect(
          yield* computed(
            window.page.getByTestId("ui-page/menu").locator(".pico-menu-problem"),
            "color",
          ),
        ).toBe(rgbOf(defaults["destructive"]?.light ?? ""));
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "says in the muted color that the + menu has nothing to open",
    () =>
      Effect.gen(function* () {
        // Turns off every first-party plugin that offers a tab in the + menu.
        const toml = [
          "@usepico/relay-ui",
          "@usepico/workspaces-ui",
          "@usepico/automation-ui",
          "@usepico/settings-ui",
        ]
          .map((name) => enabled(name, false))
          .join("");
        const { home } = yield* demoHome(toml);
        const window = yield* launch(home.home);
        yield* appearance(window, "light");
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* promise(() => window.page.getByRole("button", { name: "Open a tab" }).click());
        yield* promise(() => window.page.getByText("Nothing to open").waitFor());
        yield* settled(
          computed(window.page.getByTestId("ui-page/menu").locator(".pico-menu-empty"), "color"),
          (color) => color === rgbOf(defaults["muted-foreground"]?.light ?? ""),
        );
      }).pipe(Effect.scoped),
    180_000,
  );
  it.effect(
    "draws the asterisks of a cron expression as the UI font has them, none joined into a ligature",
    () =>
      Effect.gen(function* () {
        const { home } = yield* demoHome();
        const window = yield* launch(home.home);
        yield* settled(panels(window), (shown) => shown.length === 1);
        const widths = yield* promise(() =>
          window.page.evaluate(async () => {
            await document.fonts.ready;
            const width = (style: string) => {
              const span = document.createElement("span");
              span.style.cssText = `position: absolute; white-space: pre; ${style}`;
              span.textContent = "0 4 * * *";
              document.body.append(span);
              const { width: measured } = span.getBoundingClientRect();
              span.remove();
              return measured;
            };
            const field = document.createElement("input");
            document.body.append(field);
            const inField = getComputedStyle(field).fontVariantLigatures;
            field.remove();
            return {
              base: width(""),
              plain: width('font-feature-settings: "liga" 0, "calt" 0'),
              inField,
            };
          }),
        );
        expect(widths.base).toBe(widths.plain);
        expect(widths.inField).toBe("none");
      }).pipe(Effect.scoped),
    180_000,
  );
});
