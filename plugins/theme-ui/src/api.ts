import * as Schema from "effect/Schema";
import { Plugin } from "@usepico/kernel-api";
import { UiPlugin } from "@usepico/ui/client";

export const ThemeUiApi = Plugin.api("pico/theme-ui", {});

export const ThemeUi = UiPlugin.api("pico/theme-ui", {});

export const themeKey = "pico/theme-ui/theme";

export const ThemeName = Schema.Literals([
  "Default",
  "Arctic",
  "Catppuccin",
  "Catppuccin Frappé",
  "Catppuccin Macchiato",
  "Dracula",
  "GitHub",
  "Gruvbox",
  "Monokai",
  "One",
  "Rosé Pine",
  "Solarized",
  "Synthwave",
  "Tokyo Night",
]);
export type ThemeName = typeof ThemeName.Type;
