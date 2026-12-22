import * as Schema from "effect/Schema";
import { bind, define, type Ran } from "./hook.ts";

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
  background: { light: "#ffffff", dark: "#09090b" },
  foreground: { light: "#09090b", dark: "#fafafa" },
  card: { light: "#f4f4f5", dark: "#18181b" },
  "card-foreground": { light: "#09090b", dark: "#fafafa" },
  popover: { light: "#ffffff", dark: "#18181b" },
  "popover-foreground": { light: "#09090b", dark: "#fafafa" },
  muted: { light: "#f4f4f5", dark: "#27272a" },
  "muted-foreground": { light: "#6b6b74", dark: "#a1a1aa" },
  border: { light: "#e4e4e7", dark: "#27272a" },
  input: { light: "#e4e4e7", dark: "#3f3f46" },
  primary: { light: "#4f46e5", dark: "#a5b4fc" },
  "primary-foreground": { light: "#ffffff", dark: "#09090b" },
  secondary: { light: "#f4f4f5", dark: "#27272a" },
  "secondary-foreground": { light: "#18181b", dark: "#fafafa" },
  accent: { light: "#eef2ff", dark: "#1e1b4b" },
  "accent-foreground": { light: "#18181b", dark: "#fafafa" },
  destructive: { light: "#b91c1c", dark: "#f87171" },
  ring: { light: "#6366f1", dark: "#818cf8" },
  "chart-1": { light: "#e76e50", dark: "#2662d9" },
  "chart-2": { light: "#2a9d90", dark: "#2eb88a" },
  "chart-3": { light: "#274754", dark: "#e88c30" },
  "chart-4": { light: "#e8c468", dark: "#af57db" },
  "chart-5": { light: "#f4a462", dark: "#e23670" },
  "syntax-keyword": { light: "#cf222e", dark: "#ff7b72" },
  "syntax-string": { light: "#0a3069", dark: "#a5d6ff" },
  "syntax-comment": { light: "#59636e", dark: "#8b949e" },
  "syntax-function": { light: "#8250df", dark: "#d2a8ff" },
  "syntax-number": { light: "#0550ae", dark: "#79c0ff" },
  "syntax-type": { light: "#953800", dark: "#ffa657" },
  "syntax-variable": { light: "#116329", dark: "#7ee787" },
  "syntax-punctuation": { light: "#57606a", dark: "#b8b8b8" },
  radius: same("0.5rem"),
  "font-sans": same('system-ui, -apple-system, "Segoe UI", sans-serif'),
  "font-mono": same('ui-monospace, "SF Mono", Menlo, Consolas, monospace'),
};

const outsideOwnPrefix = ({ plugin, input, output }: Ran<Tokens>): string | undefined => {
  const prefix = `${plugin.replaceAll("/", "-")}-`;
  const added = Object.keys(output).find(
    (name) => !Object.hasOwn(input, name) && !name.startsWith(prefix),
  );
  return added === undefined
    ? undefined
    : `added the token --${added}, which is outside --${prefix}`;
};

export const Theme = {
  ...bind(
    "pico/ui",
    "theme",
    define({
      description:
        "The theme the desktop window writes on its :root as CSS custom properties: each token by its custom property name without the leading --, in letters, digits, -, _ and non-ASCII characters, such as card for --card, with its value in the light and in the dark appearance. The value starts as pico/ui's defaults, Theme.defaults: the colors background, foreground, card, card-foreground, popover, popover-foreground, muted, muted-foreground, border, input, primary, primary-foreground, secondary, secondary-foreground, accent, accent-foreground, destructive, ring, chart-1 to chart-5 and syntax-keyword, syntax-string, syntax-comment, syntax-function, syntax-number, syntax-type, syntax-variable and syntax-punctuation, and radius, font-sans and font-mono. A handler may change the values of any token, and adds tokens only under its own plugin name with / as -, such as acme-solarized-ui-glow for acme/solarized-ui; a handler that adds another token, throws or returns a value the schema rejects is skipped. A default token that the value leaves out keeps its default. The window writes a token whose light and dark values differ as light-dark(light, dark), which follows the system appearance and works only for colors, so a token that is not a color keeps one value for both.",
      value: Tokens,
      onFailure: "skip",
      check: outsideOwnPrefix,
    }),
  ),
  defaults,
};
