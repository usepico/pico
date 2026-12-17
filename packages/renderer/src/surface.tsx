import type { ReactNode } from "react";
import { View } from "react-native";
import { color, useTheme } from "./theme.tsx";

// The background of the nearest theme, filling the space its parent gives it.
export const Surface = ({ children }: { readonly children: ReactNode }) => {
  const theme = useTheme();
  return (
    <View style={{ flexGrow: 1, backgroundColor: color(theme, "$background") }}>{children}</View>
  );
};
