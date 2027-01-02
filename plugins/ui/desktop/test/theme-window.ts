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

// Milliseconds, measured inside the page, from the click event on the Save button to the first frame whose
// --background reads as the color. Playwright's own wait for the button to be actionable is not in it.
export const saveToBackground = ({ page }: Window, hex: string) =>
  promise(async () => {
    await page.evaluate(
      ({ expected, selector }) => {
        const holder = window as unknown as { saved?: Promise<number> };
        holder.saved = new Promise<number>((resolve) => {
          document.addEventListener(
            "click",
            (event) => {
              if (!(event.target instanceof Element) || !event.target.closest(selector)) return;
              const start = performance.now();
              const look = () => {
                const shown = getComputedStyle(document.documentElement)
                  .getPropertyValue("--background")
                  .trim();
                if (shown === expected) resolve(performance.now() - start);
                else requestAnimationFrame(look);
              };
              look();
            },
            { capture: true, once: true },
          );
        });
      },
      { expected: rgbOf(hex), selector: '[data-field="bar:main"]' },
    );
    await page.locator('[data-field="bar:main"]').click();
    return page.evaluate(() => (window as unknown as { saved: Promise<number> }).saved);
  });

// The channels of a computed color, which is rgb() for a plain color and color(srgb ...) for a mix.
const channelsOf = (color: string | undefined) =>
  color?.startsWith("color(srgb ")
    ? color
        .slice(11, -1)
        .split(" ")
        .map((part) => Number(part) * 255)
    : (color?.match(/\d+/gu) ?? []).map(Number);

// What `share` of the primary color over the rest of the card gives, channel by channel.
export const primaryOverCard = (scheme: "light" | "dark", share: number) => {
  const hex = (name: string) => Theme.defaults[name]?.[scheme] ?? "";
  return [1, 3, 5].map((at) => {
    const channel = (color: string) => Number.parseInt(color.slice(at, at + 2), 16);
    return share * channel(hex("primary")) + (1 - share) * channel(hex("card"));
  });
};

export const near = (color: string | undefined, expected: ReadonlyArray<number>) => {
  const actual = channelsOf(color);
  return (
    actual.length === 3 && actual.every((value, at) => Math.abs(value - (expected[at] ?? 0)) <= 1)
  );
};
