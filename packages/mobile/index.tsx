import { registerRootComponent } from "expo";
import * as Linking from "expo-linking";
import * as SecureStore from "expo-secure-store";
import { AppState } from "react-native";
import { SafeAreaProvider, useSafeAreaInsets } from "react-native-safe-area-context";
import { App, type Platform } from "@usepico/mobile/app";

const platform: Platform = {
  keychain: SecureStore,
  initialUrl: () => Linking.getInitialURL(),
  onUrl: (hear) => {
    const subscription = Linking.addEventListener("url", ({ url }) => hear(url));
    return () => subscription.remove();
  },
  openSocket: (url) => new WebSocket(url),
  foreground: {
    active: () => AppState.currentState === "active",
    onChange: (hear) => {
      const subscription = AppState.addEventListener("change", (state) => hear(state === "active"));
      return () => subscription.remove();
    },
  },
};

const Insetted = () => <App platform={platform} insets={useSafeAreaInsets()} />;

registerRootComponent(() => (
  <SafeAreaProvider>
    <Insetted />
  </SafeAreaProvider>
));
