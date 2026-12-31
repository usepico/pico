import { Plugin } from "@usepico/kernel-api";
import { Setting, SettingsApi } from "@usepico/settings/api";
import { UiApi } from "@usepico/ui/api";
import { ThemeName, ThemeUiApi, themeKey } from "./api.ts";

export default Plugin.define(ThemeUiApi, {
  requires: [UiApi, SettingsApi],
  setup: () =>
    Setting.define({
      key: themeKey,
      title: "Theme",
      description:
        "The colors of the window, by name. A name covers the light and the dark appearance, and the system still picks between them, except for a theme with one appearance such as Dracula or Monokai. A saved choice shows at once in every open window. An installed plugin that sets colors goes over the chosen theme, so with one the choice may show nothing.",
      schema: ThemeName,
      default: "Default",
    }),
});
