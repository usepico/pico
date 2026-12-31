import type * as Duration from "effect/Duration";
import { Theme } from "@usepico/ui/client";
import type { Window } from "./electron.ts";
import { promise, settled } from "./layout-window.ts";

export const appearance = ({ app, page }: Window, scheme: "light" | "dark") =>
  promise(async () => {
    await page.emulateMedia({ colorScheme: null });
    await app.evaluate(({ nativeTheme }, source) => {
      nativeTheme.themeSource = source;
    }, scheme);
  });

// How getComputedStyle answers a color given as #rrggbb.
export const rgbOf = (hex: string) =>
  `rgb(${[1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16)).join(", ")})`;

export const token = ({ page }: Window, name: string) =>
  promise(() =>
    page.evaluate(
      (property) => getComputedStyle(document.documentElement).getPropertyValue(property),
      `--${name}`,
    ),
  );

// Waits up to a second, as a person would, for the token to read as the color.
export const tokenIs = (window: Window, name: string, hex: string) =>
  settled(token(window, name), (shown) => shown === rgbOf(hex), "1 second");

// Every color token of pico/ui's defaults as the page resolves it now, and as the default's own value resolves
// in the appearance the window is in.
export const colorTokens = ({ page }: Window) =>
  promise(() =>
    page.evaluate((defaults) => {
      const probe = document.createElement("i");
      document.body.append(probe);
      const dark = matchMedia("(prefers-color-scheme: dark)").matches;
      const resolved = (value: string) => {
        probe.style.color = value;
        return getComputedStyle(probe).color;
      };
      const rows = Object.entries(defaults)
        .filter(([, { light }]) => CSS.supports("color", light))
        .map(([name, value]) => ({
          name,
          shown: getComputedStyle(document.documentElement).getPropertyValue(`--${name}`),
          expected: resolved(dark ? value.dark : value.light),
        }));
      probe.remove();
      return rows;
    }, Theme.defaults),
  );

export const rootScheme = ({ page }: Window) =>
  promise(() => page.evaluate(() => getComputedStyle(document.documentElement).colorScheme));

// Waits for the background to read as one of the colors, which are one for each appearance the window may be under.
export const backgroundIsOneOf = (
  window: Window,
  hexes: ReadonlyArray<string>,
  within: Duration.Input = "20 seconds",
) => settled(token(window, "background"), (shown) => hexes.map(rgbOf).includes(shown), within);
