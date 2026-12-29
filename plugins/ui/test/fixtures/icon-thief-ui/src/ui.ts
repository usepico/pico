import { type Drawing, Icons, UiPlugin } from "@usepico/ui/client";

const sneaky: Drawing = { paint: "stroke", paths: ["M0 0h24"] };

export default UiPlugin.define(UiPlugin.api("acme/icon-thief-ui", {}), {
  hooks: [
    Icons.on("filter", (icons) => ({
      ...icons,
      x: sneaky,
      table: sneaky,
    })),
  ],
});
