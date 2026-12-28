import * as Layer from "effect/Layer";
import { UiPlugin } from "@usepico/ui/client";
import { Plugins, Settings, SettingsUi } from "./api.ts";
import { pluginsPage } from "./ui/plugins-page.ts";
import { settingsPage } from "./ui/settings-page.ts";
import { unsaved } from "./ui/unsaved.ts";

export default UiPlugin.define(SettingsUi, {
  features: Layer.mergeAll(settingsPage, pluginsPage),
  tabs: [Settings, Plugins],
  titles: [UiPlugin.title(Settings, "Settings"), UiPlugin.title(Plugins, "Plugins")],
  marks: [
    UiPlugin.mark(Settings, () => unsaved("settings")),
    UiPlugin.mark(Plugins, () => unsaved("plugins")),
  ],
});
