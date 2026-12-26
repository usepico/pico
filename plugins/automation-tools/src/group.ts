import { AutomationApi } from "@usepico/automation/api";
import type { ToolGroup } from "@usepico/tools/api";
import { AutomationToolsApi } from "./api.ts";

const { list, start, get } = AutomationToolsApi.actions;

export const automationsGroup: ToolGroup = {
  group: "automations",
  description:
    "List, start, read and interrupt automations: workflows plugins define, such as a CI check.",
  tools: [
    {
      tool: "automation_list",
      action: list.name,
      resume: list.name,
      mode: "deferred",
      outputField: "text",
    },
    {
      tool: "automation_start",
      action: start.name,
      mode: "deferred",
      context: ["session"],
      outputField: "text",
    },
    {
      tool: "automation_executions",
      action: AutomationApi.actions.list.name,
      resume: AutomationApi.actions.list.name,
      mode: "deferred",
    },
    {
      tool: "automation_get",
      action: get.name,
      resume: get.name,
      mode: "deferred",
      outputField: "text",
    },
    {
      tool: "automation_interrupt",
      action: AutomationApi.actions.interrupt.name,
      mode: "deferred",
    },
  ],
};
