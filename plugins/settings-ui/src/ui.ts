import { UiPlugin } from "@usepico/ui/client";
import { Settings, SettingsUi } from "./api.ts";
import { page } from "./ui/page.ts";

export default UiPlugin.define(SettingsUi, {
  features: page,
  tabs: [Settings],
  titles: [UiPlugin.title(Settings, "Settings")],
});
