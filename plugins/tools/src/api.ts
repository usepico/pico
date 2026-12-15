import * as Schema from "effect/Schema";
import { ActionName, Hook, Plugin } from "@pico/kernel-api";

export const ExposedTool = Schema.Struct({
  tool: Schema.String,
  action: ActionName,
  mode: Schema.Literals(["eager", "deferred"]),
  context: Schema.optionalKey(Schema.Array(Schema.Literals(["cwd", "session"]))),
  text: Schema.optionalKey(Schema.String),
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
        "Collects the tools models may call, as groups. A group has a name, a one-line description, and its tools: the name the model calls, the action it runs, its mode, and optionally context and text. A tool's description and input schema are its action's. The model gets each eager tool in every request; it sees a deferred tool's name under its group in the system prompt, finds it with tool_search and calls it with tool_run. context lists input fields that pico/tools fills from the tool-call hook of pico/loop: cwd, the session's working directory, and session, the session's id. Each listed field is set in the action's input under the same name, replacing any value the model gave, and is left out of the input schema the model sees. An action that takes them declares them as optional input fields named cwd and session, so a caller that runs the action directly passes them or not; a context field the action's input lacks is ignored, with a warning. text names a string field of the action's output that is the text the model reads; the field is left out of the output pico/loop stores. Without text, a string output is the text and any other output is its JSON; a declared text field that an output lacks falls back to that, with a warning. A handler appends whole groups of its own tools and keeps the groups earlier handlers put in. A tool name that another tool has, that is not a valid tool name, or that is tool_search or tool_run is renamed after its action, and a group name that another group has gets a number; pico/tools logs a warning for each.",
      value: Schema.Array(ToolGroup),
      onFailure: "skip",
    }),
  },
});
