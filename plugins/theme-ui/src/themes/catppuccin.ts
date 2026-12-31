import type { Tokens } from "./tokens.ts";

export const catppuccin: Tokens = {
  sidebar: { light: "#dce0e8", dark: "#11111b" },
  background: { light: "#eff1f5", dark: "#1e1e2e" },
  foreground: { light: "#4c4f69", dark: "#cdd6f4" },
  card: { light: "#e6e9ef", dark: "#313244" },
  "card-foreground": { light: "#4c4f69", dark: "#cdd6f4" },
  popover: { light: "#eff1f5", dark: "#313244" },
  "popover-foreground": { light: "#4c4f69", dark: "#cdd6f4" },
  muted: { light: "#e6e9ef", dark: "#313244" },
  "muted-foreground": { light: "#606278", dark: "#a6adc8" },
  border: { light: "#ccd0da", dark: "#45475a" },
  input: { light: "#acb0be", dark: "#585b70" },
  primary: { light: "#8839ef", dark: "#cba6f7" },
  "primary-foreground": { light: "#eff1f5", dark: "#1e1e2e" },
  secondary: { light: "rgb(76 79 105 / 0.09)", dark: "rgb(205 214 244 / 0.09)" },
  "secondary-foreground": { light: "#4c4f69", dark: "#cdd6f4" },
  accent: { light: "rgb(76 79 105 / 0.09)", dark: "rgb(205 214 244 / 0.09)" },
  "accent-foreground": { light: "#4c4f69", dark: "#cdd6f4" },
  destructive: { light: "#c80031", dark: "#f38ba8" },
  success: { light: "#007400", dark: "#a6e3a1" },
  ring: { light: "#7287fd", dark: "#b4befe" },
  shadow: { light: "rgb(76 79 105 / 0.24)", dark: "rgb(17 17 27 / 0.75)" },
  overlay: { light: "rgb(76 79 105 / 0.22)", dark: "rgb(17 17 27 / 0.5)" },
  "chart-1": { light: "#1e66f5", dark: "#89b4fa" },
  "chart-2": { light: "#40a02b", dark: "#a6e3a1" },
  "chart-3": { light: "#fe640b", dark: "#fab387" },
  "chart-4": { light: "#8839ef", dark: "#cba6f7" },
  "chart-5": { light: "#179299", dark: "#94e2d5" },
  "syntax-keyword": { light: "#8738ee", dark: "#cba6f7" },
  "syntax-string": { light: "#1e7900", dark: "#a6e3a1" },
  "syntax-comment": { light: "#66687c", dark: "#949ab3" },
  "syntax-function": { light: "#155dec", dark: "#89b4fa" },
  "syntax-number": { light: "#b64400", dark: "#fab387" },
  "syntax-type": { light: "#965c00", dark: "#f9e2af" },
  "syntax-variable": { light: "#d10e39", dark: "#f38ba8" },
  "syntax-punctuation": { light: "#4c4f69", dark: "#cdd6f4" },
};

export const withLatte = (dark: Record<string, string>): Tokens =>
  Object.fromEntries(
    Object.entries(dark).map(([token, value]) => [
      token,
      { light: catppuccin[token]?.light ?? "", dark: value },
    ]),
  );
