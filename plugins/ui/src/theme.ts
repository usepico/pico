import * as Schema from "effect/Schema";
import { addedOutsideOwnPrefix, bind, define, type Ran } from "./hook.ts";

const TokenName = Schema.String.check(
  Schema.isPattern(/^(?!--)[-\w\u{80}-\u{10FFFF}]+$/u, {
    expected:
      "a custom property name without its leading --, in letters, digits, -, _ and non-ASCII characters, such as card",
  }),
);

const Tokens = Schema.Record(
  Schema.String,
  Schema.Struct({ light: Schema.String, dark: Schema.String }),
).check(Schema.isPropertyNames(TokenName));
type Tokens = typeof Tokens.Type;

const same = (value: string) => ({ light: value, dark: value });

const defaults: Tokens = {
  sidebar: { light: "#e9e9ed", dark: "#09090b" },
  background: { light: "#ffffff", dark: "#131316" },
  foreground: { light: "#1b1b1f", dark: "#ededf0" },
  card: { light: "#f7f7f9", dark: "#1b1b1f" },
  "card-foreground": { light: "#1b1b1f", dark: "#ededf0" },
  popover: { light: "#ffffff", dark: "#1f1f24" },
  "popover-foreground": { light: "#1b1b1f", dark: "#ededf0" },
  muted: { light: "#f3f3f6", dark: "#1b1b20" },
  "muted-foreground": { light: "#5e5e68", dark: "#9898a4" },
  border: { light: "#e2e2e8", dark: "#26262c" },
  input: { light: "#cfcfd8", dark: "#3a3a43" },
  primary: { light: "#5b45c9", dark: "#b4a2ff" },
  "primary-foreground": { light: "#ffffff", dark: "#15101f" },
  secondary: { light: "rgb(20 20 40 / 0.085)", dark: "rgb(255 255 255 / 0.09)" },
  "secondary-foreground": { light: "#1b1b1f", dark: "#ededf0" },
  accent: { light: "rgb(20 20 40 / 0.085)", dark: "rgb(255 255 255 / 0.09)" },
  "accent-foreground": { light: "#1b1b1f", dark: "#ededf0" },
  destructive: { light: "#bf3131", dark: "#f08a8a" },
  success: { light: "#1c6b45", dark: "#a6dcb8" },
  ring: { light: "#7b66e6", dark: "#8f7bea" },
  shadow: { light: "rgb(20 20 40 / 0.24)", dark: "rgb(0 0 0 / 0.75)" },
  overlay: { light: "rgb(20 20 40 / 0.22)", dark: "rgb(0 0 0 / 0.5)" },
  "chart-1": { light: "#e76e50", dark: "#2662d9" },
  "chart-2": { light: "#2a9d90", dark: "#2eb88a" },
  "chart-3": { light: "#274754", dark: "#e88c30" },
  "chart-4": { light: "#e8c468", dark: "#af57db" },
  "chart-5": { light: "#f4a462", dark: "#e23670" },
  "syntax-keyword": { light: "#a8325c", dark: "#ff9db0" },
  "syntax-string": { light: "#1c6b45", dark: "#a6dcb8" },
  "syntax-comment": { light: "#686872", dark: "#9898a4" },
  "syntax-function": { light: "#5b45c9", dark: "#c3b5ff" },
  "syntax-number": { light: "#8a5000", dark: "#f0c08a" },
  "syntax-type": { light: "#953800", dark: "#ffa657" },
  "syntax-variable": { light: "#116329", dark: "#7ee787" },
  "syntax-punctuation": { light: "#57606a", dark: "#b8b8b8" },
  radius: same("0.5rem"),
  "icon-stroke": same("1.7"),
  "font-sans": same('Onest, system-ui, -apple-system, "Segoe UI", sans-serif'),
  "font-mono": same('"Geist Mono", ui-monospace, "SF Mono", Menlo, Consolas, monospace'),
};

const outsideOwnPrefix = (ran: Ran<Tokens>): string | undefined => {
  const added = addedOutsideOwnPrefix(ran);
  return added === undefined
    ? undefined
    : `added the token --${added.name}, which is outside --${added.prefix}`;
};

export const Theme = {
  ...bind(
    "pico/ui",
    "theme",
    define({
      description:
        "The theme the desktop window writes on its :root as CSS custom properties: each token by its custom property name without the leading --, in letters, digits, -, _ and non-ASCII characters, such as card for --card, with its value in the light and in the dark appearance. The value starts as pico/ui's defaults, Theme.defaults: the colors sidebar, background, foreground, card, card-foreground, popover, popover-foreground, muted, muted-foreground, border, input, primary, primary-foreground, secondary, secondary-foreground, accent, accent-foreground, destructive, success, ring, shadow, overlay, chart-1 to chart-5 and syntax-keyword, syntax-string, syntax-comment, syntax-function, syntax-number, syntax-type, syntax-variable and syntax-punctuation, radius, font-sans and font-mono, and icon-stroke, the stroke width of every icon in the 24 px drawing, a number such as 1.7 (see pico/ui/icons). success is the green of something added or that went well, the counterpart of destructive. shadow is the color of the shadow under a layer that floats above the window, a menu, popup, dialog or notice, and overlay is the color that darkens the window behind a modal dialog; both are translucent and darker than the window in both appearances, so a plugin uses them as they are, such as box-shadow: 0 12px 36px -8px var(--shadow) and background: var(--overlay). sidebar is the canvas behind the window's Panels and under its sidebar, background is the color of a Panel, and a Panel's corners are radius plus 4px. A handler may change the values of any token, and adds tokens only under its own plugin name with / as -, such as acme-solarized-ui-glow for acme/solarized-ui; a handler that adds another token, throws or returns a value the schema rejects is skipped. A default token that the value leaves out keeps its default. The window writes a token whose light and dark values differ as light-dark(light, dark), which follows the system appearance and works only for colors, so a token that is not a color keeps one value for both, as radius and icon-stroke do. A theme whose background has one value in both appearances is one-sided: the window then takes the appearance of that color, light or dark, for its scrollbars, controls and light-dark() edges, whatever the system is set to, and goes back to the system's when the background differs again. The window starts on the tokens it wrote last for the home it shows, and keeps them until the plugins have loaded and each plugin whose handlers are a Stream has given its first list, so a handler that sets the colors may take its time without the defaults showing in between. pico/theme-ui sets the colors of the theme chosen in Settings at stage init, so a plugin that sets colors goes at stage extend, filter or final: its handler at init runs among pico/theme-ui's by plugin name and may be overwritten by it.",
      value: Tokens,
      onFailure: "skip",
      defaults,
      check: outsideOwnPrefix,
    }),
  ),
  defaults,
};
