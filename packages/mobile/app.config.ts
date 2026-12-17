import type { ExpoConfig } from "expo/config";

const config: ExpoConfig = {
  name: "pico next",
  slug: "pico-next",
  scheme: "pico-next",
  version: "0.1.0",
  orientation: "portrait",
  userInterfaceStyle: "automatic",
  ios: { bundleIdentifier: "com.usepico.next", supportsTablet: false },
  experiments: { autolinkingModuleResolution: true },
};

export default config;
