import { Theme } from "@usepico/ui/client";
import type { ThemeName } from "./api.ts";
import { arctic } from "./themes/arctic.ts";
import { catppuccin } from "./themes/catppuccin.ts";
import { catppuccinFrappe } from "./themes/catppuccin-frappe.ts";
import { catppuccinMacchiato } from "./themes/catppuccin-macchiato.ts";
import { dracula } from "./themes/dracula.ts";
import { github } from "./themes/github.ts";
import { gruvbox } from "./themes/gruvbox.ts";
import { monokai } from "./themes/monokai.ts";
import { one } from "./themes/one.ts";
import { rosePine } from "./themes/rose-pine.ts";
import { solarized } from "./themes/solarized.ts";
import { synthwave } from "./themes/synthwave.ts";
import { tokyoNight } from "./themes/tokyo-night.ts";
import type { Tokens } from "./themes/tokens.ts";

const notColors = new Set(["radius", "icon-stroke", "font-sans", "font-mono"]);

export const colorNames = Object.keys(Theme.defaults).filter((name) => !notColors.has(name));

const defaultTheme: Tokens = Object.fromEntries(
  Object.entries(Theme.defaults).filter(([name]) => !notColors.has(name)),
);

export const themes: Record<ThemeName, Tokens> = {
  Default: defaultTheme,
  Arctic: arctic,
  Catppuccin: catppuccin,
  "Catppuccin Frappé": catppuccinFrappe,
  "Catppuccin Macchiato": catppuccinMacchiato,
  Dracula: dracula,
  GitHub: github,
  Gruvbox: gruvbox,
  Monokai: monokai,
  One: one,
  "Rosé Pine": rosePine,
  Solarized: solarized,
  Synthwave: synthwave,
  "Tokyo Night": tokyoNight,
};
