import * as Schema from "effect/Schema";
import { ActionName, Hook, Plugin } from "@pico/kernel-api";

export const ExposedTool = Schema.Struct({
  tool: Schema.String,
  action: ActionName,
  mode: Schema.Literals(["eager", "deferred"]),
});
export type ExposedTool = typeof ExposedTool.Type;

export const ToolGroup = Schema.Struct({
  group: Schema.String,
  description: Schema.String,
  tools: Schema.Array(ExposedTool),
});
export type ToolGroup = typeof ToolGroup.Type;

export const ToolsApi = Plugin.api("pico/tools", {
  hooks: {
    expose: Hook.define({
      description:
        "Collects the tools models may call, as groups. A group has a name, a one-line description, and its tools: the name the model calls, the action it runs, and its mode. A tool's description and input schema are its action's. The model gets each eager tool in every request; it sees a deferred tool's name under its group in the system prompt, finds it with tool_search and calls it with tool_run. A handler appends whole groups of its own tools and keeps the groups earlier handlers put in. A tool name that another tool has, that is not a valid tool name, or that is tool_search or tool_run is renamed after its action, and a group name that another group has gets a number; pico/tools logs a warning for each.",
      value: Schema.Array(ToolGroup),
      onFailure: "skip",
    }),
  },
});
