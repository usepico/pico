import * as Schema from "effect/Schema";
import type { ActionName, CatalogEntry } from "@usepico/kernel-api";
import { type Tool, ToolName } from "@usepico/models/api";
import type { ExposedTool, ToolGroup } from "./api.ts";
import { isJsonObject } from "./json-object.ts";

type ContextField = NonNullable<ExposedTool["context"]>[number];

export interface RegisteredTool {
  readonly tool: ToolName;
  readonly action: ActionName;
  readonly resume?: ActionName;
  readonly mode: ExposedTool["mode"];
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
  readonly renamed: ReadonlyMap<string, ReadonlyArray<RegisteredTool>>;
}

const reserved: ReadonlySet<string> = new Set(["tool_search", "tool_run"]);

const isToolName = Schema.is(ToolName);
const maxName = 64;

interface Callable {
  readonly tool: string;
  readonly action: ActionName;
  readonly resume: ActionName | undefined;
  readonly mode: ExposedTool["mode"];
  readonly at: number;
  readonly group: ToolGroup;
  readonly description: string;
  readonly input: Tool["input"];
  readonly context: ReadonlyArray<ContextField>;
  readonly outputField: string | undefined;
  readonly imagesField: string | undefined;
}

const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

const groupKey = ({ group, description, tools }: ToolGroup) =>
  JSON.stringify([
    group,
    description,
    tools
      .map(
        ({
          tool,
          action,
          resume = null,
          mode,
          description: text = null,
          context = [],
          outputField = null,
          imagesField = null,
        }) => JSON.stringify([action, resume, tool, mode, context, outputField, imagesField, text]),
      )
      .toSorted(byText),
  ]);

const settings = ({ resume, context, outputField, imagesField, description }: Callable) =>
  JSON.stringify([resume ?? null, context, outputField ?? null, imagesField ?? null, description]);

const byAction = (a: Callable, b: Callable) =>
  byText(a.action, b.action) ||
  byText(a.tool, b.tool) ||
  byText(a.mode, b.mode) ||
  byText(settings(a), settings(b)) ||
  byText(groupKey(a.group), groupKey(b.group));

const counts = (names: ReadonlyArray<string>) => {
  const counted = new Map<string, number>();
  for (const name of names) counted.set(name, (counted.get(name) ?? 0) + 1);
  return counted;
};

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

const callable = (groups: ReadonlyArray<ToolGroup>, catalog: ReadonlyArray<CatalogEntry>) => {
  const actions = new Map(catalog.map((entry) => [entry.name, entry]));
  const warnings: Array<string> = [];
  const tools: Array<Callable> = [];
  for (const [at, group] of groups.entries())
    for (const each of group.tools) {
      const { tool, action, mode, context = [], outputField, imagesField } = each;
      const resumeEntry = each.resume === undefined ? undefined : actions.get(each.resume);
      const entry = actions.get(action);
      const left = `the tool ${tool} of the group ${group.group} is left out`;
      if (entry === undefined) warnings.push(`${left}: no plugin defines its action ${action}`);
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
        const resume = resumeEntry === undefined || resumeEntry.stream ? undefined : each.resume;
        if (each.resume !== undefined && resume === undefined)
          warnings.push(
            `the tool ${tool} of the group ${group.group} has no resume: ${
              resumeEntry === undefined
                ? `no plugin defines its resume action ${each.resume}`
                : `its resume action ${each.resume} is a stream, which a tool cannot call`
            }`,
          );
        tools.push({
          tool,
          action,
          resume,
          mode,
          at,
          group,
          description: each.description ?? entry.description,
          input: without(input, filled),
          context: filled,
          outputField,
          imagesField,
        });
      }
    }
  return { tools, warnings };
};

const actionBase = (action: ActionName) => {
  const flat = action.replaceAll("/", "_");
  return /^[0-9]/u.test(flat) ? `t_${flat}` : flat;
};

const numbered = (base: string, n: number) => {
  const suffix = n === 1 ? "" : `_${n}`;
  return `${base.slice(0, maxName - suffix.length)}${suffix}`;
};

const toolNames = (tools: ReadonlyArray<Callable>, warnings: Array<string>) => {
  const used = counts(tools.map(({ tool }) => tool));
  const why = (tool: string) =>
    reserved.has(tool)
      ? `pico/tools has a tool named ${tool}`
      : !isToolName(tool)
        ? "it is not a valid tool name"
        : `${used.get(tool)} tools have this name`;
  const keeps = ({ tool }: Callable) =>
    isToolName(tool) && !reserved.has(tool) && used.get(tool) === 1;
  const taken = new Set([...reserved, ...used.keys()]);
  const names = new Map<Callable, ToolName>();
  for (const each of tools) if (keeps(each)) names.set(each, ToolName.make(each.tool));
  for (const each of tools.filter((one) => !keeps(one)).toSorted(byAction)) {
    const base = actionBase(each.action);
    let n = 1;
    while (taken.has(numbered(base, n))) n++;
    const name = ToolName.make(numbered(base, n));
    taken.add(name);
    names.set(each, name);
    warnings.push(`the tool ${each.tool} of ${each.action} is renamed ${name}: ${why(each.tool)}`);
  }
  return names;
};

const groupNames = (tools: ReadonlyArray<Callable>, warnings: Array<string>) => {
  const shown = new Map<number, { readonly group: ToolGroup; readonly action: ActionName }>();
  for (const { at, group, action } of tools)
    if (!shown.has(at))
      shown.set(at, {
        group,
        action: group.tools.reduce(
          (smallest, each) => (each.action < smallest ? each.action : smallest),
          action,
        ),
      });
  const ordered = [...shown].toSorted(
    ([, a], [, b]) => byText(a.action, b.action) || byText(groupKey(a.group), groupKey(b.group)),
  );
  const used = counts(ordered.map(([, { group }]) => group.group));
  const names = new Map<number, { readonly group: ToolGroup; readonly name: string }>();
  const taken = new Set(used.keys());
  const numbers = new Map<string, number>();
  for (const [at, { group, action }] of ordered) {
    if (used.get(group.group) === 1) {
      names.set(at, { group, name: group.group });
      continue;
    }
    let n = (numbers.get(group.group) ?? 0) + 1;
    while (taken.has(`${group.group}_${n}`)) n++;
    numbers.set(group.group, n);
    const name = `${group.group}_${n}`;
    taken.add(name);
    names.set(at, { group, name });
    warnings.push(
      `the group ${group.group} of ${action} is renamed ${name}: ${used.get(group.group)} groups have this name`,
    );
  }
  return names;
};

export const registryOf = (
  groups: ReadonlyArray<ToolGroup>,
  catalog: ReadonlyArray<CatalogEntry>,
): { readonly registry: Registry; readonly warnings: ReadonlyArray<string> } => {
  const { tools, warnings } = callable(groups, catalog);
  const toolName = toolNames(tools, warnings);
  const groupName = groupNames(tools, warnings);
  const byName = (a: RegisteredTool, b: RegisteredTool) => byText(a.tool, b.tool);
  const registered = new Map(
    tools.map((each): [Callable, RegisteredTool] => [
      each,
      {
        tool: toolName.get(each) ?? ToolName.make(each.tool),
        action: each.action,
        ...(each.resume === undefined ? {} : { resume: each.resume }),
        mode: each.mode,
        group: groupName.get(each.at)?.name ?? each.group.group,
        description: each.description,
        input: each.input,
        context: each.context,
        ...(each.outputField === undefined ? {} : { outputField: each.outputField }),
        ...(each.imagesField === undefined ? {} : { imagesField: each.imagesField }),
      },
    ]),
  );
  const renamed = new Map<string, ReadonlyArray<RegisteredTool>>();
  for (const [each, now] of registered)
    if (now.tool !== each.tool)
      renamed.set(each.tool, [...(renamed.get(each.tool) ?? []), now].toSorted(byName));
  return {
    registry: {
      tools: [...registered.values()].toSorted(byName),
      groups: [...groupName]
        .map(([at, { group, name }]) => ({
          group: name,
          description: group.description,
          tools: [...registered]
            .filter(([each]) => each.at === at)
            .map(([, now]) => now)
            .toSorted(byName),
        }))
        .toSorted((a, b) => byText(a.group, b.group)),
      renamed,
    },
    warnings: warnings.toSorted(byText),
  };
};
