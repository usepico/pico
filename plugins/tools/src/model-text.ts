import { type Tool, ToolName } from "@pico/plugin-models/api";
import type { RegisteredGroup, RegisteredTool } from "./registry.ts";

export const toolSearch: Tool = {
  name: ToolName.make("tool_search"),
  description: "Search deferred tools. Returns up to 5, each with its input schema.",
  input: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
};

export const toolRun: Tool = {
  name: ToolName.make("tool_run"),
  description: "Run a tool by name.",
  input: {
    type: "object",
    properties: {
      name: { type: "string" },
      args: { type: "object", additionalProperties: true },
    },
    required: ["name", "args"],
  },
};

export const deferredPart = (groups: ReadonlyArray<RegisteredGroup>): string =>
  [
    "Deferred tools (tool_search finds, tool_run calls):",
    ...groups.map(
      ({ group, description, tools }) =>
        `- ${group} (${tools.map(({ tool }) => tool).join(", ")}): ${description}`,
    ),
  ].join("\n");

export const found = (tools: ReadonlyArray<RegisteredTool>): string =>
  tools.length === 0
    ? "No match."
    : tools
        .map(
          ({ tool, action, description, input }) =>
            `${tool} (${action}): ${description}\n${JSON.stringify(input)}`,
        )
        .join("\n\n");

export const outputText = (output: unknown): string =>
  typeof output === "string" ? output : JSON.stringify(output);

export const failedText = ({ tool, action }: RegisteredTool, code: string, message: string) =>
  `${tool} (${action}) ${code}: ${message}`;

export const renamedText = (name: string, tools: ReadonlyArray<RegisteredTool>) =>
  `${name} was renamed: ${tools.map(({ tool, action }) => `${tool} (${action})`).join(", ")}`;

export const unknownText = (name: string, closest: ReadonlyArray<string>) =>
  closest.length === 0 ? `No tool ${name}.` : `No tool ${name}. Closest: ${closest.join(", ")}`;

export const invalidText = (tool: string, message: string) =>
  `${tool} invalid: ${message.replaceAll(/\s*\n\s*/gu, " ")}`;
