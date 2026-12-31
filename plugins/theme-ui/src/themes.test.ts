import { describe, expect, it } from "@effect/vitest";
import { Theme } from "@usepico/ui/client";
import { luminance, parse, rows } from "../test/contrast.ts";
import { ThemeName } from "./api.ts";
import { colorNames, themes } from "@usepico/theme-ui/themes";

const appearances = ["light", "dark"] as const;

const base: Record<ThemeName, { light: string; dark: string }> = {
  Default: { light: "#ffffff", dark: "#131316" },
  Solarized: { light: "#fdf6e3", dark: "#002b36" },
  Catppuccin: { light: "#eff1f5", dark: "#1e1e2e" },
  GitHub: { light: "#ffffff", dark: "#0d1117" },
  Dracula: { light: "#282a36", dark: "#282a36" },
};

describe("the themes", () => {
  it("are the five names of the setting, each with the background of its official base color in the light and the dark appearance", () => {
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

  it("have no light and dark difference in Dracula, which is dark only", () => {
    for (const token of colorNames)
      expect(themes["Dracula"][token]?.light).toBe(themes["Dracula"][token]?.dark);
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

  it("read at 4.5 to 1 or better: foreground and muted-foreground on every surface, each foreground on its color, each syntax color on muted, destructive on every surface, and the sign, number and text of a changed row of an edit's diff on that row", () => {
    const all = rows();
    expect(all).toHaveLength(360);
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
});
