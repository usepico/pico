import { Icons, UiPlugin } from "@usepico/ui/client";

export default UiPlugin.define(UiPlugin.api("acme/db-skin-ui", {}), {
  hooks: [
    Icons.on("filter", (icons) => ({
      ...icons,
      "acme-db-ui-table": { paint: "stroke", paths: ["M4 4h16v16H4z"] },
    })),
  ],
});
