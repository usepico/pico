import { describe, expect, it } from "@effect/vitest";
import { ActionName, type CatalogEntry, PluginName } from "@usepico/kernel-api";
import type { ToolGroup } from "@usepico/tools/api";
import { registryOf } from "@usepico/tools/registry";

const entry = (name: string, stream = false): CatalogEntry => ({
  name: ActionName.make(name),
  plugin: PluginName.make(name.split("/").slice(0, 2).join("/")),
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

const groupsOf = (groups: ReadonlyArray<ToolGroup>, catalog = catalogOf(groups)) => {
  const { registry, warnings } = registryOf(groups, catalog);
  return {
    groups: registry.groups.map(({ group, tools }) => [group, tools.map(({ tool }) => tool)]),
    warnings,
  };
};

const leftOut = [
  group("files", [
    ["gone", "acme/a/gone"],
    ["read_z", "zeta/a/read"],
  ]),
  group("files", [["read_b", "bravo/a/read"]]),
];
const leftOutCatalog = [entry("zeta/a/read"), entry("bravo/a/read")];

describe("the registry", () => {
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

  it("gives a tool the description it is exposed with, else its action's, and the same registry whatever order tools and groups that differ only in it come in", () => {
    const read = { tool: "read", action: ActionName.make("acme/fs/read"), mode: "eager" } as const;
    const described = (...descriptions: ReadonlyArray<string>): ToolGroup => ({
      ...group("fs", []),
      tools: descriptions.map((description) => ({ ...read, description })),
    });
    const catalog = [entry("acme/fs/read")];
    const shown = (groups: ReadonlyArray<ToolGroup>) =>
      registryOf(groups, catalog).registry.tools.map(({ tool, group: name, description }) => [
        tool,
        name,
        description,
      ]);
    expect(shown([{ ...group("fs", []), tools: [read] }])).toStrictEqual([
      ["read", "fs", "Runs acme/fs/read."],
    ]);
    expect(shown([described("Reads PDF files.")])).toStrictEqual([
      ["read", "fs", "Reads PDF files."],
    ]);
    expect(shown([described("B", "A")])).toStrictEqual(shown([described("A", "B")]));
    expect(shown([described("B"), described("A")])).toStrictEqual(
      shown([described("A"), described("B")]),
    );
  });

  it("keeps a valid name one tool has, and renames after its action every tool of a clash, a tool with an invalid name and one named tool_search or tool_run, with a warning each", () => {
    const groups = [
      group("fs", [
        ["read", "acme/fs/read"],
        ["list files", "acme/fs/list"],
        ["tool_run", "acme/fs/run"],
        ["tool_search", "acme/fs/find"],
        ["ls", "acme/fs/ls"],
      ]),
      group("other", [["read", "other/fs/read"]]),
    ];
    const { registry, warnings } = registryOf(groups, catalogOf(groups));
    expect(registry.tools.map(({ tool, action }) => [tool, action])).toStrictEqual([
      ["acme_fs_find", "acme/fs/find"],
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
      tool_search: ["acme_fs_find"],
    });
    expect(warnings).toStrictEqual([
      "the tool list files of acme/fs/list is renamed acme_fs_list: it is not a valid tool name",
      "the tool read of acme/fs/read is renamed acme_fs_read: 2 tools have this name",
      "the tool read of other/fs/read is renamed other_fs_read: 2 tools have this name",
      "the tool tool_run of acme/fs/run is renamed acme_fs_run: pico/tools has a tool named tool_run",
      "the tool tool_search of acme/fs/find is renamed acme_fs_find: pico/tools has a tool named tool_search",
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
          ["s3 get", "acme/s3/get"],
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
      ["acme_s3_get", "acme/s3/get"],
      ["other_fs_read", "acme/fs/read"],
      ["other_fs_read_2", "other/fs/read"],
      ["other_fs_read_3", "other/fs/read"],
      ["t_3d_print_run", "3d/print/run"],
      ["t_3d_print_run_2", "3d/print/run"],
    ]);
  });

  it("numbers groups that share a name, in the order of each one's smallest action name, counting a tool that is left out, skipping a number another group's name has, and each time the same group comes in, with a warning each", () => {
    const todo = group("todo", [["list", "acme/todo/list"]]);
    expect([
      groupsOf([
        group("files", [["read", "other/fs/read"]]),
        group("files", [
          ["write", "acme/fs/write"],
          ["cat", "zeta/fs/cat"],
        ]),
        group("mail", [["send", "acme/mail/send"]]),
      ]),
      groupsOf(leftOut, leftOutCatalog),
      groupsOf([
        group("files", [["read", "acme/fs/read"]]),
        group("files", [["write", "bravo/fs/write"]]),
        group("files_1", [["cat", "zeta/fs/cat"]]),
      ]),
      groupsOf([todo, todo], catalogOf([todo])),
    ]).toStrictEqual([
      {
        groups: [
          ["files_1", ["cat", "write"]],
          ["files_2", ["read"]],
          ["mail", ["send"]],
        ],
        warnings: [
          "the group files of acme/fs/write is renamed files_1: 2 groups have this name",
          "the group files of other/fs/read is renamed files_2: 2 groups have this name",
        ],
      },
      {
        groups: [
          ["files_1", ["read_z"]],
          ["files_2", ["read_b"]],
        ],
        warnings: [
          "the group files of acme/a/gone is renamed files_1: 2 groups have this name",
          "the group files of bravo/a/read is renamed files_2: 2 groups have this name",
          "the tool gone of the group files is left out: no plugin defines its action acme/a/gone",
        ],
      },
      {
        groups: [
          ["files_1", ["cat"]],
          ["files_2", ["read"]],
          ["files_3", ["write"]],
        ],
        warnings: [
          "the group files of acme/fs/read is renamed files_2: 2 groups have this name",
          "the group files of bravo/fs/write is renamed files_3: 2 groups have this name",
        ],
      },
      {
        groups: [
          ["todo_1", ["acme_todo_list"]],
          ["todo_2", ["acme_todo_list_2"]],
        ],
        warnings: [
          "the group todo of acme/todo/list is renamed todo_1: 2 groups have this name",
          "the group todo of acme/todo/list is renamed todo_2: 2 groups have this name",
          "the tool list of acme/todo/list is renamed acme_todo_list: 2 tools have this name",
          "the tool list of acme/todo/list is renamed acme_todo_list_2: 2 tools have this name",
        ],
      },
    ]);
  });

  it("keeps a resume action that exists, and keeps the tool without it, with a warning, when no plugin defines it or it is a stream", () => {
    const tools = ["ok", "gone", "watch"].map((tool) => ({
      tool,
      action: ActionName.make("acme/fs/read"),
      resume: ActionName.make(`acme/fs/${tool === "ok" ? "read" : tool}`),
      mode: "eager" as const,
    }));
    const { registry, warnings } = registryOf(
      [{ group: "fs", description: "Files.", tools }],
      [entry("acme/fs/read"), entry("acme/fs/watch", true)],
    );
    expect(registry.tools.map(({ tool, resume }) => [tool, resume])).toStrictEqual([
      ["gone", undefined],
      ["ok", "acme/fs/read"],
      ["watch", undefined],
    ]);
    expect(warnings).toStrictEqual([
      "the tool gone of the group fs has no resume: no plugin defines its resume action acme/fs/gone",
      "the tool watch of the group fs has no resume: its resume action acme/fs/watch is a stream, which a tool cannot call",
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
    expect(groupsOf(groups, [entry("acme/fs/read"), entry("acme/fs/watch", true)])).toStrictEqual({
      groups: [["fs", ["read"]]],
      warnings: [
        "the tool gone of the group fs is left out: no plugin defines its action acme/fs/gone",
        "the tool watch of the group fs is left out: its action acme/fs/watch is a stream, which a tool cannot call",
      ],
    });
  });

  it("gives the same registry and warnings whatever order the groups, their tools and the catalog come in, also for same-name groups that share their smallest action, whose description holds what reads like a tool or that differ in a tool left out, and for tools that differ only in context, outputField, imagesField and resume", () => {
    const mixed = [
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
    const list = ["list", "acme/todo/list"] as const;
    const shared = [
      { ...group("todo", [list]), description: "Work todos." },
      { ...group("todo", [list]), description: "Home todos." },
      group("todo", [list, ["add", "acme/todo/add"]]),
    ];
    const lookalike = [
      {
        ...group("todo", [list]),
        description: 'D\n["acme/todo/list",null,"list","deferred",[],null,null,null]',
      },
      { ...group("todo", [list, list]), description: "D" },
    ];
    const read = ActionName.make("acme/fs/read");
    const plain = { tool: "read", action: read, mode: "deferred" } as const;
    const files = (tools: ToolGroup["tools"]): ToolGroup => ({
      group: "files",
      description: "The files tools.",
      tools,
    });
    const settings = [
      files([{ ...plain, context: ["cwd"] }]),
      files([plain]),
      files([
        { ...plain, outputField: "text" },
        { ...plain, outputField: "body" },
      ]),
      files([
        { ...plain, imagesField: "images" },
        { ...plain, imagesField: "photos" },
      ]),
      files([{ ...plain, imagesField: "images" }]),
      files([
        { ...plain, resume: read },
        { ...plain, resume: ActionName.make("acme/fs/peek") },
        plain,
      ]),
      files([{ ...plain, resume: read }]),
    ];
    const withCwd = [
      entry("acme/fs/peek"),
      {
        ...entry(read),
        input: {
          type: "object",
          properties: { path: { type: "string" }, cwd: { type: "string" } },
        },
      },
    ];
    const scenarios: ReadonlyArray<
      readonly [ReadonlyArray<ToolGroup>, ReadonlyArray<CatalogEntry>]
    > = [
      [mixed, catalogOf(mixed)],
      [shared, catalogOf(shared)],
      [lookalike, catalogOf(lookalike)],
      [leftOut, leftOutCatalog],
      [settings, withCwd],
    ];
    for (const [groups, catalog] of scenarios) {
      const forward = registryOf(groups, catalog);
      const toolsReversed = groups.map((each) => ({ ...each, tools: each.tools.toReversed() }));
      expect([
        registryOf(groups.toReversed(), catalog),
        registryOf(toolsReversed.toReversed(), catalog.toReversed()),
      ]).toStrictEqual([forward, forward]);
    }
    const described = (groups: ReadonlyArray<ToolGroup>) =>
      registryOf(groups, catalogOf(groups)).registry.groups.map(({ group, description }) => [
        group,
        description,
      ]);
    expect([described(shared), described(lookalike)]).toStrictEqual([
      [
        ["todo_1", "The todo tools."],
        ["todo_2", "Home todos."],
        ["todo_3", "Work todos."],
      ],
      [
        ["todo_1", "D"],
        ["todo_2", 'D\n["acme/todo/list",null,"list","deferred",[],null,null,null]'],
      ],
    ]);
    expect(
      registryOf(settings, withCwd)
        .registry.tools.map(({ context, outputField = null, imagesField = null, resume = null }) =>
          JSON.stringify([context, outputField, imagesField, resume]),
        )
        .toSorted(),
    ).toStrictEqual([
      '[["cwd"],null,null,null]',
      '[[],"body",null,null]',
      '[[],"text",null,null]',
      '[[],null,"images",null]',
      '[[],null,"images",null]',
      '[[],null,"photos",null]',
      '[[],null,null,"acme/fs/peek"]',
      '[[],null,null,"acme/fs/read"]',
      '[[],null,null,"acme/fs/read"]',
      "[[],null,null,null]",
      "[[],null,null,null]",
    ]);
  });
});
