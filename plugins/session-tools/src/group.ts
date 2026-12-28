import type { ToolDefinition, ToolGroup } from "@usepico/tools/api";
import { SessionToolsApi } from "./api.ts";
import { groupDescription } from "./model-text.ts";

const tool = (name: string, action: "spawn" | "send"): ToolDefinition => ({
  tool: name,
  action: SessionToolsApi.actions[action].name,
  mode: "eager",
  context: ["session"],
  outputField: "text",
});

export const sessionsGroup: ToolGroup = {
  group: "sessions",
  description: groupDescription,
  tools: [tool("session_spawn", "spawn"), tool("session_send", "send")],
};
