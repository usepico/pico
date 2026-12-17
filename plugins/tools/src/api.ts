import * as Schema from "effect/Schema";
import { ActionName, Hook, Plugin } from "@usepico/kernel-api";
import { SessionId } from "@usepico/transcript/api";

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
        "Collects the tools a session's model may call, as groups. The value is the session, the session's working directory as cwd, and groups. pico/tools runs the hook for each model request and each tool call of a session, with the session and cwd that pico/loop's request or tool-call hook gets and no groups, and reads only groups from the result. A group has a name, a one-line description, and its tools: the name the model calls, the action it runs, its mode, and optionally context and text. A tool's description and input schema are its action's. The model gets each eager tool in every request; it sees a deferred tool's name under its group in the system prompt, finds it with tool_search and calls it with tool_run. context lists input fields that pico/tools fills from the tool-call hook of pico/loop: cwd, the session's working directory, and session, the session's id. Each listed field is set in the action's input under the same name, replacing any value the model gave, and is left out of the input schema the model sees. An action that takes them declares them as optional input fields named cwd and session, so a caller that runs the action directly passes them or not; a context field the action's input lacks is ignored, with a warning. text names a string field of the action's output that is the text the model reads; pico/loop then stores the output without that field. Without text, a string output is the text the model reads and pico/loop stores no output, and any other output is read as its JSON and stored whole. When text is declared but an output is not an object whose field of that name is a string, pico/tools logs a warning and uses the rule without text. Each answer names the action that ran, also for a call through tool_run; a failed call stores no output. Extend handlers append whole groups of their own tools; filter handlers may drop groups, or tools from a group. A tool name that another tool has, that is not a valid tool name, or that is tool_search or tool_run is renamed after its action, and a group name that another group has gets a number; pico/tools logs a warning for each.",
      value: Schema.Struct({
        session: SessionId,
        cwd: Schema.String,
        groups: Schema.Array(ToolGroup),
      }),
      onFailure: "skip",
    }),
  },
});
