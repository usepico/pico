import { describe, expect, it } from "@effect/vitest";
import { ActionName, type CatalogEntry, PluginName } from "@pico/kernel-api";
import type { ToolGroup } from "@pico/plugin-tools/api";
import { registryOf } from "@pico/plugin-tools/registry";

const entry = (name: string, stream = false): CatalogEntry => ({
  name: ActionName.make(name),
  plugin: PluginName.make(name.split("/").slice(0, 2).join("/")),
  kind: "command",
  description: `Runs ${name}.`,
  input: { type: "object", properties: { path: { type: "string" } } },
  stream,
});

const group = (
  name: string,
  tools: ReadonlyArray<readonly [tool: string, action: string]>,
  mode: "eager" | "deferred" = "deferred",
): ToolGroup => ({
  group: name,
  description: `The ${name} tools.`,
  tools: tools.map(([tool, action]) => ({ tool, action: ActionName.make(action), mode })),
});

const catalogOf = (groups: ReadonlyArray<ToolGroup>) => [
  ...new Map(
    groups.flatMap(({ tools }) => tools.map(({ action }) => [action, entry(action)] as const)),
  ).values(),
];

const namesOf = (groups: ReadonlyArray<ToolGroup>) =>
  registryOf(groups, catalogOf(groups)).registry.tools.map(({ tool, action }) => [tool, action]);

const renamedOf = (groups: ReadonlyArray<ToolGroup>) =>
  Object.fromEntries(
    [...registryOf(groups, catalogOf(groups)).registry.renamed].map(([old, now]) => [
      old,
      now.map(({ tool }) => tool),
    ]),
  );

describe("the registry", () => {
  it("takes each tool's description and input schema from its action's catalog entry", () => {
    const groups = [group("fs", [["read", "acme/fs/read"]], "eager")];
    expect(registryOf(groups, catalogOf(groups))).toStrictEqual({
      registry: {
        tools: [
          {
            tool: "read",
            action: "acme/fs/read",
            mode: "eager",
            group: "fs",
            description: "Runs acme/fs/read.",
            input: { type: "object", properties: { path: { type: "string" } } },
            context: [],
          },
        ],
        groups: [
          {
            group: "fs",
            description: "The fs tools.",
            tools: [expect.objectContaining({ tool: "read" })],
          },
        ],
        renamed: new Map(),
      },
      warnings: [],
    });
  });

  it("leaves each context field its action's input has out of the tool's schema, from properties and required, and ignores one the input lacks, with a warning", () => {
    const groups: ReadonlyArray<ToolGroup> = [
      {
        group: "fs",
        description: "The fs tools.",
        tools: [
          {
            tool: "read",
            action: ActionName.make("acme/fs/read"),
            mode: "eager",
            context: ["cwd", "session"],
          },
        ],
      },
    ];
    const catalog = [
      {
        ...entry("acme/fs/read"),
        input: {
          type: "object",
          properties: { path: { type: "string" }, cwd: { type: "string" } },
          required: ["path", "cwd"],
          additionalProperties: false,
        },
      },
    ];
    const { registry, warnings } = registryOf(groups, catalog);
    expect(registry.tools.map(({ input, context }) => ({ input, context }))).toStrictEqual([
      {
        input: {
          type: "object",
          properties: { path: { type: "string" } },
          required: ["path"],
          additionalProperties: false,
        },
        context: ["cwd"],
      },
    ]);
    expect(warnings).toStrictEqual([
      "the tool read of the group fs gets no session: its action acme/fs/read has no input field session",
    ]);
  });

  it("keeps a valid name one tool has, and renames after its action every tool of a clash, a tool with an invalid name and one named tool_search or tool_run, with a warning each", () => {
    const groups = [
      group("fs", [
        ["read", "acme/fs/read"],
        ["list files", "acme/fs/list"],
        ["tool_run", "acme/fs/run"],
        ["ls", "acme/fs/ls"],
      ]),
      group("other", [["read", "other/fs/read"]]),
    ];
    const { registry, warnings } = registryOf(groups, catalogOf(groups));
    expect(registry.tools.map(({ tool, action }) => [tool, action])).toStrictEqual([
      ["acme_fs_list", "acme/fs/list"],
      ["acme_fs_read", "acme/fs/read"],
      ["acme_fs_run", "acme/fs/run"],
      ["ls", "acme/fs/ls"],
      ["other_fs_read", "other/fs/read"],
    ]);
    expect(renamedOf(groups)).toStrictEqual({
      read: ["acme_fs_read", "other_fs_read"],
      "list files": ["acme_fs_list"],
      tool_run: ["acme_fs_run"],
    });
    expect(warnings).toStrictEqual([
      "the tool list files of acme/fs/list is renamed acme_fs_list: it is not a valid tool name",
      "the tool read of acme/fs/read is renamed acme_fs_read: 2 tools have this name",
      "the tool read of other/fs/read is renamed other_fs_read: 2 tools have this name",
      "the tool tool_run of acme/fs/run is renamed acme_fs_run: pico/tools has a tool named tool_run",
    ]);
  });

  it("numbers a new name that is still taken, or that a clash took from every tool, in action-name order, starts one that would start with a digit with t_, and cuts one over 64 characters so its number fits", () => {
    const long = `acme/${"a".repeat(40)}/${"b".repeat(30)}`;
    const flat = long.replaceAll("/", "_");
    expect(
      namesOf([
        group("one", [
          ["acme_fs_ls", "acme/fs/ls"],
          ["acme_fs_ls", "acme/fs/cat"],
          ["other_fs_read", "acme/fs/read"],
          ["read", "other/fs/read"],
          ["x", long],
          ["3d", "3d/print/run"],
        ]),
        group("two", [
          ["read", "other/fs/read"],
          ["x", long],
          ["3d", "3d/print/run"],
        ]),
      ]),
    ).toStrictEqual([
      [`${flat.slice(0, 62)}_2`, long],
      [flat.slice(0, 64), long],
      ["acme_fs_cat", "acme/fs/cat"],
      ["acme_fs_ls_2", "acme/fs/ls"],
      ["other_fs_read", "acme/fs/read"],
      ["other_fs_read_2", "other/fs/read"],
      ["other_fs_read_3", "other/fs/read"],
      ["t_3d_print_run", "3d/print/run"],
      ["t_3d_print_run_2", "3d/print/run"],
    ]);
  });

  it("numbers groups that share a name, in the order of each one's smallest action name, with a warning each", () => {
    const groups = [
      group("files", [["read", "other/fs/read"]]),
      group("files", [
        ["write", "acme/fs/write"],
        ["cat", "zeta/fs/cat"],
      ]),
      group("mail", [["send", "acme/mail/send"]]),
    ];
    const { registry, warnings } = registryOf(groups, catalogOf(groups));
    expect(
      registry.groups.map(({ group, tools }) => [group, tools.map(({ tool }) => tool)]),
    ).toStrictEqual([
      ["files_1", ["cat", "write"]],
      ["files_2", ["read"]],
      ["mail", ["send"]],
    ]);
    expect(warnings).toStrictEqual([
      "the group files of acme/fs/write is renamed files_1: 2 groups have this name",
      "the group files of other/fs/read is renamed files_2: 2 groups have this name",
    ]);
  });

  it("leaves out a tool whose action no plugin defines or is a stream, with a warning each, and keeps the rest of its group", () => {
    const groups = [
      group("fs", [
        ["read", "acme/fs/read"],
        ["gone", "acme/fs/gone"],
        ["watch", "acme/fs/watch"],
      ]),
    ];
    const catalog = [entry("acme/fs/read"), entry("acme/fs/watch", true)];
    const { registry, warnings } = registryOf(groups, catalog);
    expect(registry.groups.map(({ tools }) => tools.map(({ tool }) => tool))).toStrictEqual([
      ["read"],
    ]);
    expect(warnings).toStrictEqual([
      "the tool gone of the group fs is left out: no plugin defines its action acme/fs/gone",
      "the tool watch of the group fs is left out: its action acme/fs/watch is a stream, which a tool cannot call",
    ]);
  });

  it("gives the same registry and warnings whatever order the groups and their tools come in", () => {
    const groups = [
      group("files", [
        ["read", "other/fs/read"],
        ["ls", "other/fs/ls"],
      ]),
      group("files", [
        ["read", "acme/fs/read"],
        ["bad name", "acme/fs/write"],
      ]),
      group("mail", [["read", "acme/mail/read"]]),
      group("long", [
        ["x", `acme/${"a".repeat(60)}/b`],
        ["x", `acme/${"a".repeat(60)}/c`],
      ]),
    ];
    const reversed = groups
      .map((each) => ({ ...each, tools: each.tools.toReversed() }))
      .toReversed();
    const catalog = catalogOf(groups);
    expect(registryOf(reversed, catalog.toReversed())).toStrictEqual(registryOf(groups, catalog));
  });

  it("gives the same registry whatever order same-name groups come in when they share their smallest action", () => {
    const work = { ...group("todo", [["list", "acme/todo/list"]]), description: "Work todos." };
    const home = { ...group("todo", [["list", "acme/todo/list"]]), description: "Home todos." };
    const both = group("todo", [
      ["list", "acme/todo/list"],
      ["add", "acme/todo/add"],
    ]);
    const groups = [work, home, both];
    const catalog = catalogOf(groups);
    const forward = registryOf(groups, catalog);
    expect(
      forward.registry.groups.map(({ group, description }) => [group, description]),
    ).toStrictEqual([
      ["todo_1", "The todo tools."],
      ["todo_2", "Home todos."],
      ["todo_3", "Work todos."],
    ]);
    expect(registryOf(groups.toReversed(), catalog)).toStrictEqual(forward);
  });

  it("numbers a group each time it comes in, even when the same group comes in twice", () => {
    const todo = group("todo", [["list", "acme/todo/list"]]);
    const { registry, warnings } = registryOf([todo, todo], catalogOf([todo]));
    expect(
      registry.groups.map(({ group, tools }) => [group, tools.map(({ tool }) => tool)]),
    ).toStrictEqual([
      ["todo_1", ["acme_todo_list"]],
      ["todo_2", ["acme_todo_list_2"]],
    ]);
    expect(warnings).toStrictEqual([
      "the group todo of acme/todo/list is renamed todo_1: 2 groups have this name",
      "the group todo of acme/todo/list is renamed todo_2: 2 groups have this name",
      "the tool list of acme/todo/list is renamed acme_todo_list: 2 tools have this name",
      "the tool list of acme/todo/list is renamed acme_todo_list_2: 2 tools have this name",
    ]);
  });

  it("gives the same registry whatever order same-name groups come in when a description holds what reads like a tool", () => {
    const list = ["list", "acme/todo/list"] as const;
    const one = {
      ...group("todo", [list]),
      description: 'D\n["acme/todo/list","list","deferred",[],null]',
    };
    const two = { ...group("todo", [list, list]), description: "D" };
    const catalog = catalogOf([one, two]);
    const forward = registryOf([one, two], catalog);
    expect(
      forward.registry.groups.map(({ group, description }) => [group, description]),
    ).toStrictEqual([
      ["todo_1", "D"],
      ["todo_2", 'D\n["acme/todo/list","list","deferred",[],null]'],
    ]);
    expect(registryOf([two, one], catalog)).toStrictEqual(forward);
  });

  it("numbers same-name groups by the smallest action each one exposes, counting a tool that is left out", () => {
    const a = group("files", [
      ["gone", "acme/a/gone"],
      ["read_z", "zeta/a/read"],
    ]);
    const b = group("files", [["read_b", "bravo/a/read"]]);
    const catalog = [entry("zeta/a/read"), entry("bravo/a/read")];
    const { registry, warnings } = registryOf([a, b], catalog);
    expect(
      registry.groups.map(({ group, tools }) => [group, tools.map(({ tool }) => tool)]),
    ).toStrictEqual([
      ["files_1", ["read_z"]],
      ["files_2", ["read_b"]],
    ]);
    expect(warnings).toContain(
      "the group files of acme/a/gone is renamed files_1: 2 groups have this name",
    );
    expect(registryOf([b, a], catalog)).toStrictEqual(registryOf([a, b], catalog));
  });

  it("gives the same registry whatever order tools that differ only in context and text come in", () => {
    const read = ActionName.make("acme/fs/read");
    const catalog = [
      {
        ...entry(read),
        input: {
          type: "object",
          properties: { path: { type: "string" }, cwd: { type: "string" } },
        },
      },
    ];
    const files = (tools: ToolGroup["tools"]): ToolGroup => ({
      group: "files",
      description: "The files tools.",
      tools,
    });
    const plain = { tool: "read", action: read, mode: "deferred" } as const;
    const groups = [
      files([{ ...plain, context: ["cwd"] }]),
      files([plain]),
      files([
        { ...plain, text: "text" },
        { ...plain, text: "body" },
      ]),
    ];
    const forward = registryOf(groups, catalog);
    expect(
      forward.registry.tools.map(({ context, text = null }) => JSON.stringify([context, text])),
    ).toHaveLength(4);
    expect(
      new Set(
        forward.registry.tools.map(({ context, text = null }) => JSON.stringify([context, text])),
      ),
    ).toStrictEqual(new Set(['[["cwd"],null]', "[[],null]", '[[],"text"]', '[[],"body"]']));
    const reversed = groups
      .map((each) => ({ ...each, tools: each.tools.toReversed() }))
      .toReversed();
    expect(registryOf(reversed, catalog)).toStrictEqual(forward);
  });

  it("skips a number another group's name already has when it numbers same-name groups", () => {
    const groups = [
      group("files", [["read", "acme/fs/read"]]),
      group("files", [["write", "bravo/fs/write"]]),
      group("files_1", [["cat", "zeta/fs/cat"]]),
    ];
    const { registry, warnings } = registryOf(groups, catalogOf(groups));
    expect(
      registry.groups.map(({ group, tools }) => [group, tools.map(({ tool }) => tool)]),
    ).toStrictEqual([
      ["files_1", ["cat"]],
      ["files_2", ["read"]],
      ["files_3", ["write"]],
    ]);
    expect(warnings).toStrictEqual([
      "the group files of acme/fs/read is renamed files_2: 2 groups have this name",
      "the group files of bravo/fs/write is renamed files_3: 2 groups have this name",
    ]);
  });
});
