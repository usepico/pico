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
        "Run one of a session's tools by name, as its model would call it, with the tool's context fields filled from session and cwd, and answer the action's output whole. The tools are those the expose hook gives the session, less those its profile hides; tool_search and tool_run are not among them. Fails when no tool has the name, listing the closest names or a renamed tool's new names, and when the action fails, with the tool, the code and the action's message.",
      timeout: Duration.hours(1),
      input: Schema.Struct({
        ...Where,
        name: Schema.String,
        input: Schema.Json.annotate({ description: "The tool's input, without context fields." }),
      }),
      output: Schema.Json,
    }),
    search: Action.query({
      description:
        "Search a session's tools, the ones run takes, by words. Answers every match, best first, each with its name, description and input JSON Schema without context fields; a tool named exactly the query comes first. tool_search ranks the same way and answers the first 5.",
      input: Schema.Struct({
        ...Where,
        query: Schema.String,
      }),
      output: Schema.Array(FoundTool),
    }),
  },
  hooks: {
    expose: Hook.define({
      description:
        "Runs for each model request and tool call of a session, and each run and search, to collect the tools the session's model may call, as groups; groups starts empty. The model gets each eager tool in every request; it sees a deferred tool's name under its group in the system prompt and calls it through tool_search and tool_run. context lists the input fields pico/tools fills from the tool call, cwd and session, replacing any value the model gave and leaving them out of the schema the model sees. text names a string field of the action's output that the model reads, which pico/loop then leaves out of the stored output; without text, a string output is the text and any other output is read as JSON. Extend handlers append groups of their own tools; filter handlers may drop groups, or tools from a group. A tool name that another tool has, that is not valid, or that is tool_search or tool_run is renamed after its action, and a repeated group name gets a number.",
      value: Schema.Struct({
        session: SessionId,
        cwd: Schema.String,
        groups: Schema.Array(ToolGroup),
      }),
      onFailure: "skip",
    }),
  },
});
