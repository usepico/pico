import * as Duration from "effect/Duration";
import * as Schema from "effect/Schema";
import { Action, ActionName, Hook, Plugin } from "@usepico/kernel-api";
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

const Where = {
  session: SessionId.annotate({ description: "The session whose tools to use." }),
  cwd: Schema.String.annotate({
    description: "The session's working directory, filled into tools that take cwd.",
  }),
};

const FoundTool = Schema.Struct({
  name: Schema.String,
  description: Schema.String,
  input: Schema.Record(Schema.String, Schema.Json),
});

export const ToolsApi = Plugin.api("pico/tools", {
  actions: {
    run: Action.command({
      description:
        "Run one of a session's tools by its name, as the session's model would call it, and answer the output of the tool's action as it is, also a field the tool reads to the model as text. The tools are the eager and deferred tools the expose hook gives the session, so a tool the session's profile hides is unknown here; tool_search and tool_run are not tools. The tool's context fields are filled from session and cwd. Fails when no tool has the name, with the closest names; when the tool was renamed, with its new names; and when its action fails, with the tool, the code and the action's message, as for invalid input or a call the action-call hook blocks.",
      timeout: Duration.hours(1),
      input: Schema.Struct({
        ...Where,
        name: Schema.String.annotate({ description: "The tool's name, such as bash." }),
        input: Schema.Json.annotate({ description: "The tool's input, without context fields." }),
      }),
      output: Schema.Json,
    }),
    search: Action.query({
      description:
        "Search a session's eager and deferred tools, the ones run takes, by a query of words. Answers every tool that matches, best first, each with its name, description and input JSON Schema without context fields; a tool whose name is the query comes first. The ranking is tool_search's, which answers only the first 5.",
      input: Schema.Struct({
        ...Where,
        query: Schema.String.annotate({ description: "Words to match." }),
      }),
      output: Schema.Array(FoundTool),
    }),
  },
  hooks: {
    expose: Hook.define({
      description:
        "Collects the tools a session's model may call, as groups. The value is the session, the session's working directory as cwd, and groups. pico/tools runs the hook for each model request and each tool call of a session, with the session and cwd that pico/loop's request or tool-call hook gets, and for each call of its run and search actions, with their session and cwd; it passes no groups and reads only groups from the result. A group has a name, a one-line description, and its tools: the name the model calls, the action it runs, its mode, and optionally context and text. A tool's description and input schema are its action's. The model gets each eager tool in every request; it sees a deferred tool's name under its group in the system prompt, finds it with tool_search and calls it with tool_run. context lists input fields that pico/tools fills from the tool-call hook of pico/loop: cwd, the session's working directory, and session, the session's id. Each listed field is set in the action's input under the same name, replacing any value the model gave, and is left out of the input schema the model sees. An action that takes them declares them as optional input fields named cwd and session, so a caller that runs the action directly passes them or not; a context field the action's input lacks is ignored, with a warning. text names a string field of the action's output that is the text the model reads; pico/loop then stores the output without that field. Without text, a string output is the text the model reads and pico/loop stores no output, and any other output is read as its JSON and stored whole. When text is declared but an output is not an object whose field of that name is a string, pico/tools logs a warning and uses the rule without text. Each answer names the action that ran, also for a call through tool_run; a failed call stores no output. Extend handlers append whole groups of their own tools; filter handlers may drop groups, or tools from a group. A tool name that another tool has, that is not a valid tool name, or that is tool_search or tool_run is renamed after its action, and a group name that another group has gets a number; pico/tools logs a warning for each.",
      value: Schema.Struct({
        session: SessionId,
        cwd: Schema.String,
        groups: Schema.Array(ToolGroup),
      }),
      onFailure: "skip",
    }),
  },
});
