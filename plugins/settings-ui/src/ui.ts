import * as Layer from "effect/Layer";
import { KeysUi } from "@usepico/keys-ui/api";
import { UiPlugin } from "@usepico/ui/client";
import { Plugins, Settings, SettingsUi } from "./api.ts";
import { openSettings } from "./ui/open-settings.ts";
import { pluginsPage } from "./ui/plugins-page.ts";
import { settingsPage } from "./ui/settings-page.ts";
import { unsaved } from "./ui/unsaved.ts";

export default UiPlugin.define(SettingsUi, {
  features: Layer.mergeAll(settingsPage, pluginsPage),
  commands: [openSettings],
  tabs: [Settings, Plugins],
  titles: [UiPlugin.title(Settings, "Settings"), UiPlugin.title(Plugins, "Plugins")],
  marks: [
    UiPlugin.mark(Settings, () => unsaved("settings")),
    UiPlugin.mark(Plugins, () => unsaved("plugins")),
  ],
  hooks: [
    KeysUi.hooks.bindings.on("extend", (all) => [
      ...all,
      { key: "Mod+,", command: openSettings.id },
    ]),
  ],
});
