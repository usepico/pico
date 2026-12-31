import { describe, expect, it } from "@effect/vitest";
import { Theme } from "@usepico/ui/client";
import { chipRows, luminance, parse, rows } from "../test/contrast.ts";
import { ThemeName } from "./api.ts";
import { colorNames, themes } from "@usepico/theme-ui/themes";

const appearances = ["light", "dark"] as const;

const base: Record<ThemeName, { light: string; dark: string }> = {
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
};

describe("the themes", () => {
  it("are the names of the setting, in its order, each with the background of its official base color in the light and the dark appearance", () => {
    expect(Object.keys(themes)).toStrictEqual(ThemeName.literals);
    for (const name of ThemeName.literals)
      expect(themes[name]["background"]).toStrictEqual(base[name]);
  });

  it("set every color token of pico/ui's defaults to a color, and no other token", () => {
    expect(colorNames).toContain("syntax-punctuation");
    expect(colorNames).not.toContain("radius");
    for (const name of ThemeName.literals) {
      expect(Object.keys(themes[name])).toStrictEqual(colorNames);
      for (const token of colorNames)
        for (const appearance of appearances)
          expect(() => parse(themes[name][token]?.[appearance] ?? "")).not.toThrow();
    }
  });

  it("start from pico/ui's defaults in Default", () => {
    for (const token of colorNames)
      expect(themes["Default"][token]).toStrictEqual(Theme.defaults[token]);
  });

  it("have no light and dark difference in Dracula and Monokai, which are dark only", () => {
    for (const name of ["Dracula", "Monokai"] as const)
      for (const token of colorNames)
        expect(themes[name][token]?.light, `${name} ${token}`).toBe(themes[name][token]?.dark);
  });

  it("give each Catppuccin flavor the light side of Catppuccin and its own dark side", () => {
    for (const name of ["Catppuccin Frappé", "Catppuccin Macchiato"] as const)
      for (const token of colorNames) {
        expect(themes[name][token]?.light, `${name} ${token}`).toBe(
          themes["Catppuccin"][token]?.light,
        );
      }
    for (const name of ["Catppuccin Frappé", "Catppuccin Macchiato"] as const)
      expect(themes[name]["background"]?.dark).not.toBe(themes["Catppuccin"]["background"]?.dark);
  });

  it("cast a shadow and a backdrop darker than the window in both appearances", () => {
    for (const name of ThemeName.literals)
      for (const appearance of appearances)
        for (const token of ["shadow", "overlay"]) {
          const window = luminance(parse(themes[name]["background"]?.[appearance] ?? ""));
          const darker = luminance(parse(themes[name][token]?.[appearance] ?? ""));
          expect(darker, `${name} ${appearance} ${token}`).toBeLessThan(window);
          expect(
            parse(themes[name][token]?.[appearance] ?? "")[3],
            `${name} ${appearance} ${token}`,
          ).toBeGreaterThan(0);
        }
  });

  it("read at 4.5 to 1 or better: foreground and muted-foreground on every surface, each foreground on its color, each syntax color on muted, destructive and success on every surface", () => {
    const all = rows();
    expect(all).toHaveLength(980);
    expect(all.filter(({ ratio }) => ratio < 4.5)).toStrictEqual([]);
  });

  it("keep each theme's look: eight different syntax colors, a muted surface other than the background, and muted-foreground quieter than foreground", () => {
    const all = rows();
    for (const name of ThemeName.literals)
      for (const appearance of appearances) {
        const where = `${name} ${appearance}`;
        const syntax = colorNames
          .filter((token) => token.startsWith("syntax-"))
          .map((token) => themes[name][token]?.[appearance]);
        expect(new Set(syntax).size, where).toBe(8);
        expect(themes[name]["muted"]?.[appearance], where).not.toBe(
          themes[name]["background"]?.[appearance],
        );
        const on = (pair: string) =>
          all.find(
            (row) => row.theme === name && row.appearance === appearance && row.pair === pair,
          )?.ratio ?? 0;
        expect(on("muted-foreground on background"), where).toBeLessThan(
          on("foreground on background"),
        );
      }
  });

  it("read a mention chip at 4.5 to 1 or better in every theme, except where the reply link of that theme is itself below it", () => {
    const all = chipRows();
    const reply = (theme: string, appearance: string) =>
      all.find(
        (row) =>
          row.theme === theme &&
          row.appearance === appearance &&
          row.pair === "reply link: primary on background",
      )?.ratio ?? 0;
    const low = all
      .filter((row) => row.ratio < 4.5)
      .map((row) => `${row.theme} ${row.appearance} ${row.pair}`);
    expect(low).toStrictEqual([
      "GitHub dark reply link: primary on background",
      "GitHub dark chip in bubble: primary on chip",
      "GitHub dark chip in unsent message: primary on chip",
    ]);
    for (const row of all.filter((each) => each.pair.includes("primary on chip")))
      expect(row.ratio).toBeGreaterThanOrEqual(reply(row.theme, row.appearance) - 0.005);
  });
});
