// The theme plugin an author writes for a live theme: a setting with theme names, and Theme handlers that a
// Stream gives from the setting, so the window recolors as soon as the setting is saved. They are at stage
// extend, to go over pico/theme-ui, whose handlers run at init. Night and Paper have one background in both
// appearances, written in notations that only the browser reads. As a user's plugin it is written into a
// home's user/plugins/.
import type { Files } from "./user-plugins.ts";

export const themeSetting = "acme/theme/name";

export const acmeTheme: Files = {
  "package.json": JSON.stringify({
    name: "@acme/theme",
    type: "module",
    exports: { ".": "./src/index.ts", "./ui": "./src/ui.ts" },
  }),
  "src/index.ts": `import { Plugin } from "@usepico/kernel-api";
import { Setting, SettingsApi } from "@usepico/settings/api";
import * as Schema from "effect/Schema";

export default Plugin.define(Plugin.api("acme/theme", {}), {
  requires: [SettingsApi],
  setup: () =>
    Setting.define({
      key: "${themeSetting}",
      title: "Theme",
      description: "The colors of the window.",
      schema: Schema.Literals(["Default", "Solarized", "Night", "Paper"]),
      default: "Default",
    }),
});
`,
  "src/ui.ts": `import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { SettingsApi } from "@usepico/settings/api";
import { Daemon, Theme, UiPlugin } from "@usepico/ui/client";

const themes = {
  Default: {
    background: { light: "#ffffff", dark: "#131316" },
    sidebar: { light: "#e9e9ed", dark: "#09090b" },
    card: { light: "#f7f7f9", dark: "#1b1b1f" },
    foreground: { light: "#1b1b1f", dark: "#ededf0" },
  },
  Solarized: {
    background: { light: "#fdf6e3", dark: "#002b36" },
    sidebar: { light: "#eee8d5", dark: "#073642" },
    card: { light: "#eee8d5", dark: "#073642" },
    foreground: { light: "#657b83", dark: "#93a1a1" },
  },
  Night: { background: { light: "oklch(20% 0.02 240)", dark: "oklch(20% 0.02 240)" } },
  Paper: {
    background: { light: "color(srgb 0.98 0.96 0.9)", dark: "color(srgb 0.98 0.96 0.9)" },
  },
};

export default UiPlugin.define(UiPlugin.api("acme/theme", {}), {
  hooks: Stream.unwrap(
    Effect.map(Daemon, (daemon) =>
      daemon.subscribe(SettingsApi.actions.watch, { keys: ["${themeSetting}"] }).pipe(
        Stream.map((values) => [
          Theme.on("extend", (tokens) => ({
            ...tokens,
            ...themes[values["${themeSetting}"] as keyof typeof themes],
            primary: { light: "#268bd2", dark: "#268bd2" },
          })),
        ]),
        Stream.orDie,
      ),
    ),
  ),
});
`,
};
