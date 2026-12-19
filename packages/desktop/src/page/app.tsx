import { useMemo } from "react";
import { Text, View } from "react-native";
import {
  alwaysInFront,
  attemptingToConnect,
  attemptingToReconnect,
  connected,
  type Shown,
  useConnection,
} from "@usepico/renderer";
import type { Bridge } from "../bridge.ts";
import { attempt } from "./connect.ts";

const said = (shown: Shown<string>) => {
  switch (shown._tag) {
    case "Starting":
      return undefined;
    case "Connected":
      return connected;
    case "Down":
      return (shown.down.lost ? attemptingToReconnect : attemptingToConnect)(shown.down.failure);
  }
};

// The window: whether it is connected to the pico/server of its home, or why not.
export const App = ({ bridge }: { readonly bridge: Bridge }) => {
  const connect = useMemo(() => attempt(bridge), [bridge]);
  const text = said(useConnection(connect, alwaysInFront));
  return (
    <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: 24 }}>
      {text === undefined ? null : <Text style={{ textAlign: "center" }}>{text}</Text>}
    </View>
  );
};
