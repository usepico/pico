export type LayerName =
  | "kernel-api"
  | "kernel"
  | "sqlite"
  | "fts"
  | "time-text"
  | "host-mark"
  | "ulid"
  | "release-blob"
  | "highlight"
  | "device-channel"
  | "relay-channel"
  | "relay-service"
  | "page"
  | "desktop"
  | "mobile"
  | "plugin"
  | "page-build"
  | "host"
  | "daemon"
  | "runtime";

export interface Layer {
  readonly dir: string;
  readonly imports: ReadonlyArray<LayerName>;
  readonly testImports?: ReadonlyArray<LayerName>;
  // The entries of plugins and of the page layer this layer's code imports: each plugin's /api entry
  // when unset, or any entry they export.
  readonly pluginEntries?: "exported";
}

export const layers: Readonly<Record<LayerName, Layer>> = {
  "kernel-api": { dir: "packages/kernel-api", imports: [] },
  kernel: { dir: "packages/kernel", imports: ["kernel-api"] },
  sqlite: { dir: "packages/sqlite", imports: [] },
  fts: { dir: "packages/fts", imports: [] },
  "time-text": { dir: "packages/time-text", imports: [] },
  "host-mark": { dir: "packages/host-mark", imports: [] },
  ulid: { dir: "packages/ulid", imports: [] },
  "release-blob": { dir: "packages/release-blob", imports: [] },
  highlight: { dir: "packages/highlight", imports: [] },
  "device-channel": { dir: "packages/device-channel", imports: [] },
  "relay-channel": { dir: "packages/relay-channel", imports: [] },
  "relay-service": {
    dir: "packages/relay-service",
    imports: ["relay-channel"],
    testImports: ["device-channel"],
  },
  // The front end that apps share, and the desktop and phone apps, clients of pico/server rather than plugins.
  // They come before plugin, whose plugins/* would read them as plugins/ui.
  page: {
    dir: "plugins/ui/page",
    imports: ["plugin", "device-channel", "relay-channel", "page-build"],
    testImports: ["kernel", "relay-service"],
    pluginEntries: "exported",
  },
  desktop: {
    dir: "plugins/ui/desktop",
    imports: ["page", "plugin", "page-build", "daemon", "host-mark"],
    testImports: ["kernel"],
    pluginEntries: "exported",
  },
  mobile: {
    dir: "plugins/ui/mobile",
    imports: ["page", "plugin", "relay-channel", "page-build", "daemon", "host-mark"],
    testImports: ["kernel", "relay-service"],
    pluginEntries: "exported",
  },
  plugin: {
    dir: "plugins/*",
    imports: [
      "kernel-api",
      "sqlite",
      "fts",
      "time-text",
      "ulid",
      "highlight",
      "device-channel",
      "relay-channel",
      "plugin",
      "daemon",
    ],
    testImports: ["kernel", "relay-service"],
  },
  "page-build": { dir: "packages/page-build", imports: [], testImports: ["kernel"] },
  host: {
    dir: "packages/host",
    imports: ["kernel-api", "kernel", "page-build"],
    testImports: ["plugin"],
  },
  daemon: { dir: "packages/daemon", imports: ["host", "kernel-api", "page-build"] },
  runtime: {
    dir: "packages/runtime",
    imports: ["daemon", "plugin", "release-blob"],
    testImports: ["host", "device-channel", "relay-channel", "relay-service"],
    pluginEntries: "exported",
  },
};
