import { Theme, UiPlugin } from "@usepico/ui/client";

// Adds a token outside its own name, which the theme hook skips.
export default UiPlugin.define(UiPlugin.api("acme/token-thief-ui", {}), {
  hooks: [
    Theme.on("filter", (tokens) => ({ ...tokens, glow: { light: "#ff0000", dark: "#ff0000" } })),
  ],
});
