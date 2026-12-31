import * as Duration from "effect/Duration";
import * as Schema from "effect/Schema";
import { Action, ActionName, Hook, Plugin, PluginName } from "@usepico/kernel-api";
import { SessionId } from "@usepico/transcript/api";

export const toolRunName = "tool_run";

export const ToolRunInput = Schema.Struct({
  name: Schema.String,
  args: Schema.Record(Schema.String, Schema.Json),
});
export type ToolRunInput = typeof ToolRunInput.Type;

export const ToolDefinition = Schema.Struct({
  tool: Schema.String,
  action: ActionName,
  resume: Schema.optionalKey(
    ActionName.annotate({
      description:
        "Another action that pico/tools calls instead of action when a run resumes after pico stopped during a call to this tool. Name one that can tell what became of the call, or action itself when a second run is safe; leave resume out otherwise. It gets the input and context fields action would, and its output is read with the same outputField and imagesField. Without resume the call's outcome is unknown, and the loop tells the model so. A tool_run call uses the inner tool's resume.",
    }),
  ),
  mode: Schema.Literals(["eager", "deferred"]).annotate({
    description:
      "eager: the model gets the tool in every request. deferred: the system prompt names the tool under its group; the model finds it with tool_search and calls it with tool_run.",
  }),
  description: Schema.optionalKey(
    Schema.String.annotate({
      description:
        "What the model reads as the tool's description, in place of the action's. Give it when the text differs from the action's. A text that depends on the session, such as which plugins are on, is set in pico/tools/session-tools.",
    }),
  ),
  context: Schema.optionalKey(
    Schema.Array(Schema.Literals(["cwd", "session", "call"])).annotate({
      description:
        "Input fields pico/tools fills from the tool call, replacing any value the model gave. The action declares each one as an input field of that name, and a caller that runs the action directly fills it itself. The schema the model sees leaves them out. call is the id of the tool call, which a call through tool_run takes from the tool_run call; pico/tools/run has no tool call, so there call is left out, and an action that lists call declares it optional.",
    }),
  ),
  outputField: Schema.optionalKey(
    Schema.String.annotate({
      description:
        "Name of a string field of the action's output. The model reads that field's value as the tool's result, and the stored output keeps the other fields. Without outputField, the model reads a string output as it is and any other output as JSON.",
    }),
  ),
  imagesField: Schema.optionalKey(
    Schema.String.annotate({
      description:
        "Name of a field of the action's output that lists references pico/images/add answered. The model sees those images after the tool's text, and the stored output keeps the other fields. An output without the field shows no image.",
    }),
  ),
});
export type ToolDefinition = typeof ToolDefinition.Type;

export const ToolGroup = Schema.Struct({
  group: Schema.String,
  description: Schema.String.annotate({
    description:
      "What the group's tools do, in one line. The model reads it in the system prompt beside the names of the group's deferred tools; it does not see it for eager tools.",
  }),
  tools: Schema.Array(ToolDefinition),
});
export type ToolGroup = typeof ToolGroup.Type;

const Where = {
  session: SessionId.annotate({ description: "The session whose tools to use." }),
  cwd: Schema.String.annotate({
    description: "The session's working directory, filled into tools with cwd in their context.",
  }),
};

const FoundTool = Schema.Struct({
  name: Schema.String,
  description: Schema.String,
  input: Schema.Record(Schema.String, Schema.Json),
});

export const ToolsApi = Plugin.api("pico/tools", {
  actions: {
    run: Action.define({
      description:
        "Run one of a session's tools by name, as its model would call it, with the tool's context fields filled from session and cwd, and answer the action's output whole. The tools are those registered by the plugins that are on for the session, as pico/tools/session-tools leaves them; tool_search and tool_run are not among them. Fails when no tool has the name, listing the closest names, when the action fails, with the tool, the code and the action's message, and when pico/loop/plugins-on fails.",
      timeout: Duration.hours(1),
      input: Schema.Struct({
        ...Where,
        name: Schema.String,
        input: Schema.Json.annotate({ description: "The tool's input, without context fields." }),
      }),
      output: Schema.Json,
    }),
    search: Action.define({
      description:
        "Search a session's tools, the ones run takes, by words. Answers every match, best first, each with its name, description and input JSON Schema without context fields; a tool named exactly the query comes first. tool_search covers only the deferred ones and answers the first 5.",
      timeout: Duration.seconds(30),
      input: Schema.Struct({
        ...Where,
        query: Schema.String,
      }),
      output: Schema.Array(FoundTool),
    }),
  },
  hooks: {
    register: Hook.define({
      description:
        "Runs once per start for each plugin that is on, in pico/kernel/start-check, to collect the tools the plugin provides. The value starts empty; a handler returns it with its own groups added after the ones it received. Only that plugin's handlers run, which makes the plugin the owner of the tools it registers. Register a tool whenever the plugin is on, for every session: a handler runs again only after pico restarts, and pico/tools/session-tools decides what a session's model sees. For tools whose names are known only while pico runs, register one tool whose action takes the name as input. A tool keeps the name it is registered with. A name registered twice, also by one plugin, refuses the start and names the plugins; tool_search and tool_run belong to pico/tools. A tool with an invalid name, a missing action or a stream action is left out with a warning. A tool takes its input schema from its action, and its description too unless it gives its own, so describe the action for the model that calls it. When a handler fails or does not return within its timeout, the plugin has no tools until pico restarts, also none that an earlier handler returned. pico/tools stops waiting for a plugin after 12 seconds, whatever timeout its handler sets.",
      value: Schema.Array(ToolGroup),
      onFailure: "fail",
    }),
    "session-tools": Hook.define({
      description:
        "Runs for each model request and tool call of a session, and each run, search and pico/loop/render, to decide which of the registered tools the session's model may call. groups starts with the registered tools of the plugins that are on for the session, each with description filled in, its own or its action's. plugins holds those plugins, taken from the request or tool-call hook's value, or from pico/loop/plugins-on for run and search; no other plugin's handlers of this hook run. A handler that runs a hook of its own passes plugins on to Hooks.run, and every handler returns session, cwd and plugins unchanged. A handler can drop tools or change a tool's description, which it may build on the one it received; pico/tools takes nothing else back, and ignores with a warning a tool that was not registered. A handler leaves every other field of every tool as it came, because handlers after it, such as pico/profiles', decide by them. A handler does not bring back a tool that an earlier handler dropped. A tool a handler returns without a description keeps the registered one. Extend handlers change descriptions; filter handlers drop tools or groups.",
      value: Schema.Struct({
        session: SessionId,
        cwd: Schema.String,
        plugins: Schema.Array(PluginName),
        groups: Schema.Array(ToolGroup),
      }),
      onFailure: "skip",
    }),
  },
});
