import { Platform } from "react-native";

// The default theme names its fonts System and Menlo, which not every platform knows.
const families: Readonly<Record<string, string | undefined>> =
  Platform.select({
    web: {
      System: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
      Menlo: "ui-monospace, Menlo, Consolas, monospace",
    },
    ios: { System: undefined, Menlo: "Menlo" },
    android: { System: undefined, Menlo: "monospace" },
  }) ?? {};

export const fontFamily = (name: string): string | undefined =>
  Object.hasOwn(families, name) ? families[name] : name;
