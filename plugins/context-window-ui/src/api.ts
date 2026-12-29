import { ControlView } from "@usepico/composer-ui/api";
import { Plugin } from "@usepico/kernel-api";
import { UiPlugin } from "@usepico/ui/client";

export const ContextWindowUiApi = Plugin.api("pico/context-window-ui", {});

export const meterType = "pico/context-window-ui/meter";
export const Meter = ControlView(meterType);

export const warningToken = "pico-context-window-ui-warning";

export const ContextWindowUi = UiPlugin.api("pico/context-window-ui", { features: [Meter] });
