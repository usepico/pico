import { registerRootComponent } from "expo";
import * as Crypto from "expo-crypto";
import * as Linking from "expo-linking";
import * as SecureStore from "expo-secure-store";
import { SafeAreaProvider, useSafeAreaInsets } from "react-native-safe-area-context";
import { parse, SvgXml } from "react-native-svg";
import { App, type Platform } from "@usepico/mobile/app";

const platform: Platform = {
  keychain: SecureStore,
  initialUrl: () => Linking.getInitialURL(),
  onUrl: (hear) => {
    const subscription = Linking.addEventListener("url", ({ url }) => hear(url));
    return () => subscription.remove();
  },
  sha256: (text) => Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, text),
  openSocket: (url) => new WebSocket(url),
  svg: {
    // parse turns the root's children into React elements once its middleware returns.
    parse: (xml, inspect) => {
      parse(xml, (root) => {
        inspect(root);
        return root;
      });
    },
    Draw: ({ xml, width, height }) => <SvgXml xml={xml} width={width} height={height} />,
  },
};

const Insetted = () => <App platform={platform} insets={useSafeAreaInsets()} />;

registerRootComponent(() => (
  <SafeAreaProvider>
    <Insetted />
  </SafeAreaProvider>
));
