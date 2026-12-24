import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { ImageRef } from "@usepico/images/api";
import { type Tool, ToolName } from "@usepico/models/api";
import { isJsonObject } from "./json-object.ts";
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

export interface Shown {
  readonly text: string;
  readonly output?: Schema.Json;
}

export const shown = (output: Schema.Json): Shown =>
  typeof output === "string" ? { text: output } : { text: JSON.stringify(output), output };

export const shownBy = (field: string, output: Schema.Json): Shown | undefined => {
  if (!isJsonObject(output)) return undefined;
  const { [field]: text, ...rest } = output;
  return typeof text === "string" ? { text, output: rest } : undefined;
};

const imageRefs = Schema.decodeUnknownOption(Schema.Array(ImageRef));

export interface Pictured {
  readonly images?: ReadonlyArray<ImageRef>;
  readonly rest: Schema.Json;
}

export const imagesBy = (field: string, output: Schema.Json): Pictured | undefined => {
  if (!isJsonObject(output) || !Object.hasOwn(output, field)) return { rest: output };
  const { [field]: found, ...rest } = output;
  const images = Option.getOrUndefined(imageRefs(found));
  return images === undefined ? undefined : { images, rest };
};

export const failedText = ({ tool, action }: RegisteredTool, code: string, message: string) =>
  `${tool} (${action}) ${code}: ${message}`;

export const renamedText = (name: string, tools: ReadonlyArray<RegisteredTool>) =>
  `${name} was renamed: ${tools.map(({ tool, action }) => `${tool} (${action})`).join(", ")}`;

export const renamedToolText = (name: string, tools: ReadonlyArray<RegisteredTool>) =>
  `${name} was renamed: ${tools.map(({ tool }) => tool).join(", ")}`;

export const runFailedText = ({ tool, action }: RegisteredTool, code: string, message: string) =>
  `${tool} ${code}: ${message.replaceAll(action, tool)}`;

export const unknownText = (name: string, closest: ReadonlyArray<string>) =>
  closest.length === 0 ? `No tool ${name}.` : `No tool ${name}. Closest: ${closest.join(", ")}`;

export const invalidText = (tool: string, message: string) => `${tool} invalid: ${message}`;
