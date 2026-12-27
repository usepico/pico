import { Theme, UiPlugin } from "@usepico/ui/client";

export default UiPlugin.define(UiPlugin.api("acme/solarized-ui", {}), {
  hooks: [
    Theme.on("filter", (tokens) => ({
      ...tokens,
      background: { light: "#fdf6e3", dark: "#002b36" },
      card: { light: "#eee8d5", dark: "#073642" },
      "acme-solarized-ui-glow": { light: "#b58900", dark: "#cb4b16" },
    })),
  ],
});
