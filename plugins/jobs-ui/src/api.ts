import { PanelView } from "@usepico/composer-ui/api";
import { Plugin } from "@usepico/kernel-api";
import { UiPlugin } from "@usepico/ui/client";

export const trayType = "pico/jobs-ui/tray";

export const JobsUiApi = Plugin.api("pico/jobs-ui", {});

export const TrayPanel = PanelView(trayType);

export const JobsUi = UiPlugin.api("pico/jobs-ui", { features: [TrayPanel] });
