import * as Schema from "effect/Schema";
import type { ActionName, CatalogEntry, PluginName, StartProblem } from "@usepico/kernel-api";
import { type Tool, ToolName } from "@usepico/models/api";
import type { ToolDefinition, ToolGroup } from "./api.ts";
import { isJsonObject } from "./json-object.ts";

type ContextField = NonNullable<ToolDefinition["context"]>[number];

export interface RegisteredTool {
  readonly tool: ToolName;
  readonly action: ActionName;
  readonly resume?: ActionName;
  readonly mode: ToolDefinition["mode"];
  readonly group: string;
  readonly description: string;
  readonly input: Tool["input"];
  readonly context: ReadonlyArray<ContextField>;
  readonly outputField?: string;
  readonly imagesField?: string;
}

export interface RegisteredGroup {
  readonly group: string;
  readonly description: string;
  readonly tools: ReadonlyArray<RegisteredTool>;
}

export interface Registry {
  readonly tools: ReadonlyArray<RegisteredTool>;
  readonly groups: ReadonlyArray<RegisteredGroup>;
}

export interface Registration {
  readonly plugin: PluginName;
  readonly at: number;
  readonly group: ToolGroup;
  readonly definition: ToolDefinition;
  readonly tool: RegisteredTool;
}

export interface Collected {
  readonly plugin: PluginName;
  readonly groups: ReadonlyArray<ToolGroup>;
}

const ownTools = ["tool_search", "tool_run"];
const ownPlugin = "pico/tools" as PluginName;

const isToolName = Schema.is(ToolName);

const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

const propertiesOf = (input: Tool["input"]) => {
  const properties = input["properties"];
  return isJsonObject(properties) ? properties : {};
};

const without = (input: Tool["input"], fields: ReadonlyArray<Schema.Json>): Tool["input"] => {
  if (fields.length === 0) return input;
  const required = input["required"];
  return {
    ...input,
    properties: Object.fromEntries(
      Object.entries(propertiesOf(input)).filter(([field]) => !fields.includes(field)),
    ),
    ...(Array.isArray(required)
      ? { required: required.filter((field) => !fields.includes(field)) }
      : {}),
  };
};

const scopeOf = (plugin: string) => plugin.slice(0, plugin.indexOf("/"));

const byPlugin = (a: string, b: string) =>
  Number(scopeOf(b) === "pico") - Number(scopeOf(a) === "pico") || byText(a, b);

const conflictOf = (tool: string, claimed: ReadonlyArray<PluginName>): StartProblem => {
  const plugins = [...new Set(claimed)].toSorted(byPlugin);
  const [first, second, ...more] = plugins;
  return {
    plugins,
    message:
      second === undefined
        ? `tool "${tool}" is in ${first} more than once`
        : more.length === 0
          ? `tool "${tool}" is in both ${first} and ${second}`
          : `tool "${tool}" is in ${[first, second, ...more.slice(0, -1)].join(", ")} and ${more.at(-1)}`,
  };
};

interface Callable {
  readonly plugin: PluginName;
  readonly group: ToolGroup;
  readonly definition: ToolDefinition;
  readonly tool: RegisteredTool;
}

export const registrationsOf = (
  collected: ReadonlyArray<Collected>,
  catalog: ReadonlyArray<CatalogEntry>,
): {
  readonly registrations: ReadonlyArray<Registration>;
  readonly problems: ReadonlyArray<StartProblem>;
  readonly warnings: ReadonlyArray<string>;
} => {
  const actions = new Map(catalog.map((entry) => [entry.name, entry]));
  const warnings: Array<string> = [];
  const callable: Array<Callable> = [];
  for (const { plugin, groups } of collected)
    for (const group of groups)
      for (const each of group.tools) {
        const { tool, action, mode, context = [], outputField, imagesField } = each;
        const left = `the tool ${tool} of the group ${group.group} of ${plugin} is left out`;
        const entry = actions.get(action);
        if (!isToolName(tool)) warnings.push(`${left}: it is not a valid tool name`);
        else if (entry === undefined)
          warnings.push(`${left}: no plugin defines its action ${action}`);
        else if (entry.stream)
          warnings.push(`${left}: its action ${action} is a stream, which a tool cannot call`);
        else {
          // The kernel makes a catalog entry's input with Schema.toJsonSchemaDocument, so it is JSON.
          const input = entry.input as Tool["input"];
          const fields = propertiesOf(input);
          const filled = context.filter((field) => Object.hasOwn(fields, field));
          for (const field of context)
            if (!filled.includes(field))
              warnings.push(
                `the tool ${tool} of the group ${group.group} gets no ${field}: its action ${action} has no input field ${field}`,
              );
          const resumeEntry = each.resume === undefined ? undefined : actions.get(each.resume);
          const resume = resumeEntry === undefined || resumeEntry.stream ? undefined : each.resume;
          if (each.resume !== undefined && resume === undefined)
            warnings.push(
              `the tool ${tool} of the group ${group.group} has no resume: ${
                resumeEntry === undefined
                  ? `no plugin defines its resume action ${each.resume}`
                  : `its resume action ${each.resume} is a stream, which a tool cannot call`
              }`,
            );
          const description = each.description ?? entry.description;
          callable.push({
            plugin,
            group,
            definition: { ...each, description },
            tool: {
              tool: ToolName.make(tool),
              action,
              ...(resume === undefined ? {} : { resume }),
              mode,
              group: group.group,
              description,
              input: without(input, filled),
              context: filled,
              ...(outputField === undefined ? {} : { outputField }),
              ...(imagesField === undefined ? {} : { imagesField }),
            },
          });
        }
      }
  const claims = new Map<string, Array<PluginName>>(ownTools.map((tool) => [tool, [ownPlugin]]));
  for (const { plugin, tool } of callable)
    claims.set(tool.tool, [...(claims.get(tool.tool) ?? []), plugin]);
  const conflicting = new Set(
    [...claims].filter(([, plugins]) => plugins.length > 1).map(([tool]) => tool),
  );
  const problems = [...conflicting]
    .toSorted(byText)
    .map((tool) => conflictOf(tool, claims.get(tool) ?? []));
  const kept = callable.filter(({ tool }) => !conflicting.has(tool.tool));
  const groups = new Map<ToolGroup, Array<Callable>>();
  for (const each of kept) groups.set(each.group, [...(groups.get(each.group) ?? []), each]);
  const smallest = (tools: ReadonlyArray<Callable>) =>
    tools.reduce(
      (first, { tool }) => (tool.tool < first ? tool.tool : first),
      tools[0]?.tool.tool ?? "",
    );
  const registrations = [...groups.values()]
    .toSorted(
      (a, b) =>
        byText(a[0]?.group.group ?? "", b[0]?.group.group ?? "") ||
        byText(smallest(a), smallest(b)),
    )
    .flatMap((tools, at) => tools.map((each): Registration => ({ ...each, at })));
  return { registrations, problems, warnings: warnings.toSorted(byText) };
};

export const offered = (
  registrations: ReadonlyArray<Registration>,
  plugins: ReadonlyArray<PluginName>,
): ReadonlyArray<ToolGroup> => {
  const groups = new Map<number, { readonly group: ToolGroup; tools: Array<ToolDefinition> }>();
  for (const { plugin, at, group, definition } of registrations) {
    if (!plugins.includes(plugin)) continue;
    const entry = groups.get(at) ?? { group, tools: [] };
    entry.tools.push(definition);
    groups.set(at, entry);
  }
  return [...groups.values()].map(({ group, tools }) => ({ ...group, tools }));
};

export const registryOf = (
  registrations: ReadonlyArray<Registration>,
  plugins: ReadonlyArray<PluginName>,
  returned: ReadonlyArray<ToolGroup>,
): { readonly registry: Registry; readonly warnings: ReadonlyArray<string> } => {
  const available = new Map<string, Registration>(
    registrations
      .filter(({ plugin }) => plugins.includes(plugin))
      .map((each) => [each.tool.tool, each]),
  );
  const warnings: Array<string> = [];
  const kept = new Map<string, Registration & { readonly text: string }>();
  for (const { tools } of returned)
    for (const { tool, description } of tools) {
      const registration = available.get(tool);
      if (registration === undefined)
        warnings.push(
          `the tool ${tool} is left out: no plugin that is on for the session registered it`,
        );
      else if (!kept.has(tool))
        kept.set(tool, { ...registration, text: description ?? registration.tool.description });
    }
  const ordered = [...kept.values()].toSorted((a, b) => byText(a.tool.tool, b.tool.tool));
  const tools = ordered.map(({ tool, text }): RegisteredTool => ({ ...tool, description: text }));
  const groups = new Map<number, { readonly group: ToolGroup; tools: Array<RegisteredTool> }>();
  for (const [index, { at, group }] of ordered.entries()) {
    const entry = groups.get(at) ?? { group, tools: [] };
    const member = tools[index];
    if (member !== undefined) entry.tools.push(member);
    groups.set(at, entry);
  }
  return {
    registry: {
      tools,
      groups: [...groups.values()]
        .map(({ group, tools: members }) => ({
          group: group.group,
          description: group.description,
          tools: members,
        }))
        .toSorted((a, b) => byText(a.group, b.group)),
    },
    warnings: warnings.toSorted(byText),
  };
};
