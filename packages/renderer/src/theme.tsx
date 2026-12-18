import { createContext, type ReactNode, useContext, useMemo } from "react";
import { Platform, useColorScheme } from "react-native";
import {
  defaults,
  merge,
  resolveColor,
  type Scheme,
  type TextStyle,
  type ThemeLayer,
  type ThemeTable,
} from "@usepico/ui-api";
import { fontFamily } from "./fonts.ts";

const Table = createContext<ThemeTable>(defaults);

export const ThemeTableProvider = Table.Provider;

export interface Theme {
  readonly table: ThemeTable;
  readonly scheme: Scheme;
}

export const useTheme = (): Theme => {
  const table = useContext(Table);
  const scheme = useColorScheme() === "dark" ? "dark" : "light";
  return useMemo(() => ({ table, scheme }), [table, scheme]);
};

export const ThemeLayerProvider = ({
  layer,
  children,
}: {
  readonly layer: ThemeLayer;
  readonly children: ReactNode;
}) => {
  const parent = useContext(Table);
  const table = useMemo(() => merge(parent, layer), [parent, layer]);
  return <Table.Provider value={table}>{children}</Table.Provider>;
};

const colorKeys = new Set(["color", "backgroundColor", "borderColor"]);

export type Resolved = Readonly<Record<string, string | number | undefined>>;

export const color = ({ table, scheme }: Theme, value: string) =>
  resolveColor(table, scheme, value);

// Turns $token colors, $radius and $font-* into the values the theme gives them in this scheme. A
// phone has no pointer to draw a cursor for.
export const resolveStyle = (theme: Theme, style: TextStyle | undefined): Resolved => {
  const resolved: Record<string, string | number | undefined> = {};
  const { radius, fonts } = theme.table[theme.scheme];
  for (const [key, value] of Object.entries(style ?? {})) {
    if (key === "cursor" && Platform.OS !== "web") continue;
    if (typeof value === "string" && colorKeys.has(key)) resolved[key] = color(theme, value);
    else if (key === "borderRadius" && value === "$radius") resolved[key] = radius;
    else if (key === "fontFamily")
      resolved[key] = fontFamily(value === "$font-mono" ? fonts.mono : fonts.sans);
    else resolved[key] = value;
  }
  return resolved;
};
