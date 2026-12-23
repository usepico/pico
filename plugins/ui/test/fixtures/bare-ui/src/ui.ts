import { Theme, UiPlugin } from "@usepico/ui/client";

export default UiPlugin.define(UiPlugin.api("acme/bare-ui", {}), {
  hooks: [
    Theme.on("filter", (tokens) => ({
      ...Object.fromEntries(Object.entries(tokens).filter(([name]) => name !== "card")),
      "acme-bare-ui-ran": { light: "yes", dark: "yes" },
    })),
  ],
});
