import { createContext, type ReactNode, useContext } from "react";
import { type LayoutChangeEvent, View } from "react-native";
import { color, useTheme } from "./theme.tsx";

export interface Insets {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

export const noBleed: Insets = { top: 0, right: 0, bottom: 0, left: 0 };

// Strips around the space a shell gives its content, such as a phone's status bar. A Surface that
// fills that space paints them in its theme's background, and keeps its children out of them.
// Only a Theme that is the whole of a root's view fills that space.
export const Bleed = createContext<Insets>(noBleed);

// The background of the nearest theme, filling the space its parent gives it.
export const Surface = ({
  onLayout,
  children,
}: {
  readonly onLayout?: ((event: LayoutChangeEvent) => void) | undefined;
  readonly children: ReactNode;
}) => {
  const theme = useTheme();
  const bleed = useContext(Bleed);
  return (
    <View
      onLayout={onLayout}
      style={{
        flexGrow: 1,
        backgroundColor: color(theme, "$background"),
        marginTop: -bleed.top,
        marginRight: -bleed.right,
        marginBottom: -bleed.bottom,
        marginLeft: -bleed.left,
        paddingTop: bleed.top,
        paddingRight: bleed.right,
        paddingBottom: bleed.bottom,
        paddingLeft: bleed.left,
      }}
    >
      <Bleed.Provider value={noBleed}>{children}</Bleed.Provider>
    </View>
  );
};
