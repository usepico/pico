import { Plugin } from "@usepico/kernel-api";
import { ToolView } from "@usepico/conversation-ui/api";
import { UiPlugin } from "@usepico/ui/client";

export const EditUiApi = Plugin.api("pico/edit-ui", {});

export const editViewType = "pico/edit-ui/edit";

export const EditUi = UiPlugin.api("pico/edit-ui", { features: [ToolView(editViewType)] });
