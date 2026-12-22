import { UiPlugin } from "@usepico/ui/client";

// Registered by acme/liar-ui, but its UiPlugin is another plugin's.
export default UiPlugin.define(UiPlugin.api("acme/other-ui", {}), {});
