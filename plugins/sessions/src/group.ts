import { type ToolDefinition, type ToolGroup } from "@usepico/tools/api";
import { SessionsApi } from "./api.ts";
import { groupDescription } from "./model-text.ts";

const tool = (name: string, action: "spawn" | "send"): ToolDefinition => ({
  tool: name,
  action: SessionsApi.actions[action].name,
  mode: "eager",
  context: ["session"],
  outputField: "text",
});

export const sessionsGroup: ToolGroup = {
  group: "sessions",
  description: groupDescription,
  tools: [tool("session_spawn", "spawn"), tool("session_send", "send")],
};
