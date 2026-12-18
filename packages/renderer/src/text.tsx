import { createContext, type ReactNode, useContext } from "react";
import { type LayoutChangeEvent, Text, View } from "react-native";
import type { TextStyle } from "@usepico/ui-api";
import { resolveStyle, useTheme } from "./theme.tsx";

export const InText = createContext(false);

export const topText: TextStyle = { color: "$foreground", fontFamily: "$font-sans" };

export const StyledText = ({
  style,
  numberOfLines,
  selectable,
  onLayout,
  children,
}: {
  readonly style?: TextStyle | undefined;
  readonly onLayout?: ((event: LayoutChangeEvent) => void) | undefined;
  readonly numberOfLines?: number | undefined;
  readonly selectable?: boolean | undefined;
  readonly children: ReactNode;
}) => {
  const theme = useTheme();
  const inText = useContext(InText);
  return (
    <Text
      onLayout={onLayout}
      style={resolveStyle(theme, inText ? style : { ...topText, ...style })}
      {...(numberOfLines === undefined ? {} : { numberOfLines })}
      {...(selectable === undefined ? {} : { selectable })}
    >
      <InText.Provider value={true}>{children}</InText.Provider>
    </Text>
  );
};

export const gapText = (what: string) =>
  `Cannot show ${what}: this version of the app does not support it`;

export const Placeholder = ({
  text,
  onLayout,
}: {
  readonly text: string;
  readonly onLayout?: ((event: LayoutChangeEvent) => void) | undefined;
}) => {
  const theme = useTheme();
  const inText = useContext(InText);
  const muted: TextStyle = { color: "$muted-foreground", fontSize: 12 };
  if (inText)
    return (
      <StyledText style={muted} onLayout={onLayout}>
        {`[${text}]`}
      </StyledText>
    );
  return (
    <View
      role="alert"
      onLayout={onLayout}
      style={resolveStyle(theme, {
        borderWidth: 1,
        borderColor: "$border",
        borderRadius: "$radius",
        padding: 8,
      })}
    >
      <StyledText style={muted}>{text}</StyledText>
    </View>
  );
};
