import { FirstOpen, UiPlugin } from "@usepico/ui/client";

export default UiPlugin.define(UiPlugin.api("acme/first-open-ui", {}), {
  hooks: [FirstOpen.on("final", () => "pico/automation-ui/automations")],
});
