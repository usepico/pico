import { Theme, UiPlugin } from "@usepico/ui/client";

export default UiPlugin.define(UiPlugin.api("acme/thin-icons-ui", {}), {
  hooks: [
    Theme.on("filter", (tokens) => ({
      ...tokens,
      "icon-stroke": { light: "1.25", dark: "1.25" },
    })),
  ],
});
