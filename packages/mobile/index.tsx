import { registerRootComponent } from "expo";
import * as Crypto from "expo-crypto";
import * as Linking from "expo-linking";
import * as SecureStore from "expo-secure-store";
import * as SQLite from "expo-sqlite";
import { AppState, View } from "react-native";
import { SafeAreaProvider, useSafeAreaInsets } from "react-native-safe-area-context";
import { parse, SvgXml } from "react-native-svg";
import { App, type Platform } from "@usepico/mobile/app";

// Opened by the first statement, so a failure to open rejects a call the store handles.
let database: Promise<SQLite.SQLiteDatabase> | undefined;
const opened = () => (database ??= SQLite.openDatabaseAsync("client.db"));

const platform: Platform = {
  keychain: SecureStore,
  initialUrl: () => Linking.getInitialURL(),
  onUrl: (hear) => {
    const subscription = Linking.addEventListener("url", ({ url }) => hear(url));
    return () => subscription.remove();
  },
  sha256: (text) => Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, text),
  openSocket: (url) => new WebSocket(url),
  sql: {
    rows: async (sql, params) =>
      (await opened()).getAllAsync<object>(sql, params as SQLite.SQLiteBindParams),
    values: async (sql, params) => {
      const statement = await (await opened()).prepareAsync(sql);
      try {
        const result = await statement.executeForRawResultAsync<Record<string, unknown>>(
          params as SQLite.SQLiteBindParams,
        );
        return await result.getAllAsync();
      } finally {
        await statement.finalizeAsync();
      }
    },
  },
  foreground: {
    active: () => AppState.currentState === "active",
    onChange: (hear) => {
      const subscription = AppState.addEventListener("change", (state) => hear(state === "active"));
      return () => subscription.remove();
    },
  },
  svg: {
    // parse turns the root's children into React elements once its middleware returns.
    parse: (xml, inspect) => {
      parse(xml, (root) => {
        inspect(root);
        return root;
      });
    },
    // SvgXml reports the layout of what it draws, not its own box.
    Draw: ({ xml, width, height, onLayout }) => (
      <View style={{ width, height }} onLayout={onLayout}>
        <SvgXml xml={xml} width={width} height={height} />
      </View>
    ),
  },
};

const Insetted = () => <App platform={platform} insets={useSafeAreaInsets()} />;

registerRootComponent(() => (
  <SafeAreaProvider>
    <Insetted />
  </SafeAreaProvider>
));
