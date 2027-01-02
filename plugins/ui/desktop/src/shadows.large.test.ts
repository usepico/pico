import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { Locator } from "playwright";
import { tempDir } from "@usepico/kernel/testing";
import { BuiltApp, pixelOf, shownOnLinux, type Window } from "../test/electron.ts";
import { keysList, mod, press } from "../test/keys-home.ts";
import {
  boxOf as panelBox,
  openFromTree,
  panels,
  promise,
  sessionRow,
  settled,
} from "../test/layout-window.ts";
import { boxOf, homeWithSessions, launchWithBox, sessions } from "../test/palette-home.ts";
import { FirstParty } from "../test/pico.ts";
import { panel as userPlugin } from "../test/user-plugins.ts";
import { emptyPanel } from "../test/panel-with.ts";

const [layoutId] = sessions.layout;

const glow = userPlugin("glow", {
  contributes: `hooks: [Theme.on("filter", (tokens) => ({ ...tokens, shadow: { light: "#ff0000", dark: "#ff0000" } }))],`,
});

const scheme = ({ page }: Window, name: "dark" | "light") =>
  promise(async () => {
    await page.emulateMedia({ colorScheme: name });
    await page.waitForTimeout(300);
  });

// The color of each blurred layer of the element's box-shadow: a layer with a blur radius, which is what
// draws a shadow, whereas a ring has none.
const blurred = (target: Locator) =>
  promise(() =>
    target.evaluate((element) =>
      getComputedStyle(element)
        .boxShadow.split(/,\s(?![^(]*\))/u)
        .filter((layer) => !layer.includes("inset"))
        .map((layer) => layer.split(/\s(?=-?\d+(?:\.\d+)?px)/u))
        .filter(([, , , blur]) => blur !== undefined && Number.parseFloat(blur) > 0)
        .map(([color]) => color),
    ),
  );

const variable = ({ page }: Window, name: string) =>
  promise(() =>
    page.evaluate((property) => {
      const probe = document.createElement("i");
      probe.style.color = `var(${property})`;
      document.body.append(probe);
      const color = getComputedStyle(probe).color;
      probe.remove();
      return color;
    }, name),
  );

const pixelAt = ({ page }: Window, x: number, y: number) =>
  promise(async () =>
    pixelOf(await page.screenshot({ clip: { x, y, width: 1, height: 1 }, scale: "css" })),
  );

const near = (found: ReadonlyArray<number> | undefined, expected: ReadonlyArray<number>) =>
  expect(found?.map((channel, i) => Math.abs(channel - (expected[i] ?? 0)))).toSatisfy(
    (gaps: ReadonlyArray<number>) => gaps.every((gap) => gap <= 2),
  );

const start = (plugins: Parameters<typeof homeWithSessions>[0] = {}) =>
  Effect.gen(function* () {
    const { home } = yield* homeWithSessions(plugins);
    const window = yield* launchWithBox(home.home, yield* tempDir);
    yield* promise(() => window.page.setViewportSize({ width: 1000, height: 700 }));
    yield* shownOnLinux(window);
    yield* settled(panels(window), (shown) => shown.length === 1);
    return window;
  });

const searchBox = (window: Window) =>
  Effect.gen(function* () {
    yield* press(window, mod("k"));
    yield* promise(() => boxOf(window).waitFor());
    yield* Effect.sleep("400 millis");
  });

const treeMenu = (window: Window) =>
  Effect.gen(function* () {
    yield* openFromTree(window, layoutId);
    yield* promise(async () => {
      await sessionRow(window, layoutId).click({ button: "right" });
      await window.page.getByRole("menu").waitFor();
    });
    yield* Effect.sleep("300 millis");
  });

const presetsMenu = ({ page }: Window) =>
  promise(async () => {
    await page.getByRole("button", { name: "New Space from a layout" }).click();
    await page.getByTestId("ui-page/menu").and(page.locator(":popover-open")).waitFor();
  });

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "4 minutes",
})("the shadows and backdrops of the desktop window", (it) => {
  it.effect(
    "draws a black shadow under each floating layer and darkens the window behind the search box in each appearance, from the shadow and overlay tokens",
    () =>
      Effect.gen(function* () {
        const window = yield* start();
        const { page } = window;
        const box = yield* panelBox(emptyPanel(window));
        const away = [
          Math.round(box.x + box.width - 30),
          Math.round(box.y + box.height - 30),
        ] as const;
        const expected = {
          dark: { shadow: "rgba(0, 0, 0, 0.75)", behind: [10, 10, 11] },
          light: { shadow: "rgba(20, 20, 40, 0.24)", behind: [203, 203, 208] },
        } as const;

        for (const name of ["dark", "light"] as const) {
          yield* scheme(window, name);
          expect(yield* variable(window, "--shadow")).toBe(expected[name].shadow);
          expect(yield* variable(window, "--overlay")).toBe(
            name === "dark" ? "rgba(0, 0, 0, 0.5)" : "rgba(20, 20, 40, 0.22)",
          );
          yield* searchBox(window);
          expect(yield* blurred(boxOf(window))).toStrictEqual([expected[name].shadow]);
          near(yield* pixelAt(window, ...away), expected[name].behind);
          yield* press(window, "Escape");
          yield* promise(() => boxOf(window).waitFor({ state: "hidden" }));
        }

        yield* scheme(window, "dark");
        yield* press(window, mod("/"));
        yield* promise(() => keysList(window).waitFor());
        expect(yield* blurred(keysList(window))).toStrictEqual([expected.dark.shadow]);
        near(yield* pixelAt(window, ...away), expected.dark.behind);
        yield* press(window, "Escape");
        yield* promise(() => keysList(window).waitFor({ state: "hidden" }));

        yield* presetsMenu(window);
        expect(
          yield* blurred(
            window.page.getByTestId("ui-page/menu").and(window.page.locator(":popover-open")),
          ),
        ).toStrictEqual([expected.dark.shadow]);
        yield* press(window, "Escape");
        yield* treeMenu(window);
        expect(yield* blurred(window.page.getByRole("menu"))).toStrictEqual([expected.dark.shadow]);
        yield* press(window, "Escape");
        yield* promise(() => page.getByRole("button", { name: /^Model: / }).click());
        const picker = page.getByRole("dialog", { name: "Model" });
        yield* promise(() => picker.waitFor());
        yield* promise(() =>
          picker.evaluate((popup) =>
            Promise.all(popup.getAnimations().map((animation) => animation.finished)),
          ),
        );
        expect(yield* blurred(picker)).toStrictEqual([expected.dark.shadow]);
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "turns the search box, the menu of the session tree and the menu of the window red when a theme plugin sets the shadow token",
    () =>
      Effect.gen(function* () {
        const window = yield* start({ glow });
        yield* scheme(window, "dark");
        yield* searchBox(window);
        expect(yield* blurred(boxOf(window))).toStrictEqual(["rgb(255, 0, 0)"]);
        yield* press(window, "Escape");
        yield* presetsMenu(window);
        expect(
          yield* blurred(
            window.page.getByTestId("ui-page/menu").and(window.page.locator(":popover-open")),
          ),
        ).toStrictEqual(["rgb(255, 0, 0)"]);
        yield* press(window, "Escape");
        yield* treeMenu(window);
        expect(yield* blurred(window.page.getByRole("menu"))).toStrictEqual(["rgb(255, 0, 0)"]);
      }).pipe(Effect.scoped),
    240_000,
  );
  it.effect(
    "gives every blurred shadow and every backdrop that the window's stylesheets declare a color that is black in the dark appearance",
    () =>
      Effect.gen(function* () {
        const window = yield* start();
        yield* scheme(window, "dark");
        const { shadows, backdrops } = yield* promise(() =>
          window.page.evaluate(() => {
            const rules: Array<CSSStyleRule> = [];
            const walk = (list: CSSRuleList) => {
              for (const rule of list) {
                if (rule instanceof CSSStyleRule) rules.push(rule);
                else if (rule instanceof CSSMediaRule && matchMedia(rule.conditionText).matches)
                  walk(rule.cssRules);
              }
            };
            for (const sheet of document.styleSheets) walk(sheet.cssRules);
            const defined = new Set<string>(document.documentElement.style);
            for (const rule of rules) for (const name of rule.style) defined.add(name);
            const probe = document.body.appendChild(document.createElement("i"));
            for (const rule of rules)
              for (const name of rule.style)
                if (name.startsWith("--") && name.endsWith("shadow"))
                  probe.style.setProperty(name, rule.style.getPropertyValue(name));
            const canvas = document.createElement("canvas").getContext("2d", {
              willReadFrequently: true,
            });
            const rgba = (color: string) => {
              if (canvas === null) throw new Error("no canvas");
              canvas.clearRect(0, 0, 1, 1);
              canvas.fillStyle = "#ff00ff";
              canvas.fillStyle = color;
              canvas.fillRect(0, 0, 1, 1);
              const [r = 0, g = 0, b = 0, a = 0] = canvas.getImageData(0, 0, 1, 1).data;
              return `rgba(${r}, ${g}, ${b}, ${a})`;
            };
            const computed = (property: "boxShadow" | "backgroundColor", value: string) => {
              probe.style[property] = "";
              probe.style[property] = value;
              return getComputedStyle(probe)[property];
            };
            const shadows: Array<string> = [];
            const backdrops: Array<string> = [];
            for (const { selectorText, style } of rules) {
              const shadow = style.getPropertyValue("box-shadow");
              const drawn = shadow === "" || shadow === "none" ? "" : computed("boxShadow", shadow);
              const typo = [...shadow.matchAll(/var\((--[\w-]+)/gu)].some(
                ([, name]) => !defined.has(name ?? ""),
              );
              if (drawn === "none" && typo) shadows.push(`${selectorText}: unresolved ${shadow}`);
              else if (drawn !== "" && drawn !== "none")
                for (const layer of drawn.split(/,\s(?![^(]*\))/u)) {
                  const lengths = layer.match(/-?[\d.]+px/gu) ?? [];
                  if (!layer.includes("inset") && Number.parseFloat(lengths[2] ?? "0") > 0)
                    shadows.push(
                      `${selectorText}: ${rgba(layer.replace(/-?[\d.]+px/gu, "").trim())}`,
                    );
                }
              const background = style.getPropertyValue("background");
              if (selectorText.includes("backdrop") && background !== "")
                backdrops.push(`${selectorText}: ${computed("backgroundColor", background)}`);
            }
            probe.remove();
            return { shadows, backdrops };
          }),
        );
        const black = (line: string) => /: rgba?\(0, 0, 0(?:, [\d.]+)?\)$/u.test(line);
        expect(shadows.length).toBeGreaterThan(15);
        expect(backdrops.length).toBeGreaterThan(3);
        expect({
          shadows: shadows.filter((line) => !black(line)),
          backdrops: backdrops.filter((line) => !line.endsWith(": rgba(0, 0, 0, 0.5)")),
        }).toStrictEqual({ shadows: [], backdrops: [] });
      }).pipe(Effect.scoped),
    240_000,
  );
});
