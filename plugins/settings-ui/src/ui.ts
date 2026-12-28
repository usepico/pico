import * as Layer from "effect/Layer";
import { UiPlugin } from "@usepico/ui/client";
import { Plugins, Settings, SettingsUi } from "./api.ts";
import { tabTitle } from "./ui/title.ts";
import { pluginsPage } from "./ui/plugins-page.ts";
import { settingsPage } from "./ui/settings-page.ts";

export default UiPlugin.define(SettingsUi, {
  features: Layer.mergeAll(settingsPage, pluginsPage),
  tabs: [Settings, Plugins],
  titles: [
    UiPlugin.title(Settings, { menu: "Settings", tab: () => tabTitle("settings", "Settings") }),
    UiPlugin.title(Plugins, { menu: "Plugins", tab: () => tabTitle("plugins", "Plugins") }),
  ],
});
