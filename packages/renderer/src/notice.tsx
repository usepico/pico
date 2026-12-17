import { View } from "react-native";
import { StyledText } from "./text.tsx";

// A message that takes the place of a whole view, centered in it.
export const Notice = ({ text }: { readonly text: string }) => (
  <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: 24 }}>
    <StyledText style={{ color: "$muted-foreground", textAlign: "center" }}>{text}</StyledText>
  </View>
);

// A one-line message above a view that stays on screen.
export const Banner = ({ text }: { readonly text: string }) => (
  <View role="status" style={{ paddingHorizontal: 12, paddingVertical: 6 }}>
    <StyledText style={{ color: "$muted-foreground", fontSize: 12 }}>{text}</StyledText>
  </View>
);
