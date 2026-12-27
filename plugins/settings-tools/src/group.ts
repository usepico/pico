import type { ToolGroup } from "@usepico/tools/api";
import { SettingsToolsApi } from "./api.ts";

const { list, save } = SettingsToolsApi.actions;

export const settingsGroup: ToolGroup = {
  group: "settings",
  description: "List and change pico's settings, such as how long automations are kept.",
  tools: [
    {
      tool: "settings_list",
      action: list.name,
      resume: list.name,
      mode: "deferred",
      outputField: "text",
    },
    { tool: "settings_save", action: save.name, mode: "deferred", outputField: "text" },
  ],
};
