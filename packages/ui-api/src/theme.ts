import * as Schema from "effect/Schema";
import { Color, TokenName } from "./color.ts";
import { defaultForeground } from "./palette.ts";

export const baseColors = [
  "background",
  "foreground",
  "card",
  "card-foreground",
  "popover",
  "popover-foreground",
  "primary",
  "primary-foreground",
  "secondary",
  "secondary-foreground",
  "muted",
  "muted-foreground",
  "accent",
  "accent-foreground",
  "destructive",
  "destructive-foreground",
  "border",
  "input",
  "ring",
  "chart-1",
  "chart-2",
  "chart-3",
  "chart-4",
  "chart-5",
  "success",
  "success-foreground",
  "warning",
  "warning-foreground",
  "info",
  "info-foreground",
  "code",
  "code-foreground",
  "diff-addition",
  "diff-deletion",
  "syntax.keyword",
  "syntax.string",
  "syntax.function",
  "syntax.type",
  "syntax.constant",
  "syntax.number",
  "syntax.comment",
  "syntax.operator",
  "syntax.tag",
  "syntax.property",
  "syntax.punctuation",
] as const;
export type BaseColor = (typeof baseColors)[number];

export const Scheme = Schema.Literals(["light", "dark"]);
export type Scheme = typeof Scheme.Type;

export const ThemeMode = Schema.Struct({
  colors: Schema.optionalKey(
    Schema.Record(Schema.String, Color).check(Schema.isPropertyNames(TokenName)),
  ),
  radius: Schema.optionalKey(Schema.Finite),
  fonts: Schema.optionalKey(
    Schema.Struct({
      sans: Schema.optionalKey(Schema.String),
      mono: Schema.optionalKey(Schema.String),
    }),
  ),
});
export type ThemeMode = typeof ThemeMode.Type;

export const ThemeLayer = Schema.Struct({
  light: Schema.optionalKey(ThemeMode),
  dark: Schema.optionalKey(ThemeMode),
});
export type ThemeLayer = typeof ThemeLayer.Type;

export interface SchemeTable {
  readonly colors: Readonly<Record<string, Color>>;
  readonly radius: number;
  readonly fonts: { readonly sans: string; readonly mono: string };
}
export type ThemeTable = Readonly<Record<Scheme, SchemeTable>>;

const mergeScheme = (table: SchemeTable, layer: ThemeMode | undefined): SchemeTable => ({
  colors: { ...table.colors, ...layer?.colors },
  radius: layer?.radius ?? table.radius,
  fonts: { ...table.fonts, ...layer?.fonts },
});

export const merge = (table: ThemeTable, layer: ThemeLayer): ThemeTable => ({
  light: mergeScheme(table.light, layer.light),
  dark: mergeScheme(table.dark, layer.dark),
});

const follow = (colors: SchemeTable["colors"], color: Color): string | undefined => {
  const seen = new Set<string>();
  let value: Color | undefined = color;
  while (value !== undefined && value.startsWith("$")) {
    if (seen.has(value)) return undefined;
    seen.add(value);
    const name = value.slice(1);
    value = Object.hasOwn(colors, name) ? colors[name] : undefined;
  }
  return value;
};

export const resolveColor = (table: ThemeTable, scheme: Scheme, color: Color): string => {
  const { colors } = table[scheme];
  return follow(colors, color) ?? follow(colors, "$foreground") ?? defaultForeground[scheme];
};
