import { describe, expect, it } from "@effect/vitest";
import { ActionName, type CatalogEntry, PluginName } from "@usepico/kernel-api";
import type { ToolGroup } from "@usepico/tools/api";
import { offered, registrationsOf, registryOf } from "@usepico/tools/registry";

const plugin = (name: string) => PluginName.make(name);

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

const collected = (...each: ReadonlyArray<readonly [string, ...Array<ToolGroup>]>) =>
  each.map(([name, ...groups]) => ({ plugin: plugin(name), groups }));

const catalogFor = (list: ReturnType<typeof collected>) =>
  catalogOf(list.flatMap(({ groups }) => groups));

describe("the tools plugins register", () => {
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
    const { registrations, warnings } = registrationsOf(
      [{ plugin: plugin("acme/fs"), groups }],
      catalog,
    );
    expect(registrations.map(({ tool: { input, context } }) => ({ input, context }))).toStrictEqual(
      [
        {
          input: {
            type: "object",
            properties: { path: { type: "string" } },
            required: ["path"],
            additionalProperties: false,
          },
          context: ["cwd"],
        },
      ],
    );
    expect(warnings).toStrictEqual([
      "the tool read of the group fs gets no session: its action acme/fs/read has no input field session",
    ]);
  });

  it("gives a tool the description it registers with, else its action's, to a session-tools handler and in the registry", () => {
    const read = { tool: "read", action: ActionName.make("acme/fs/read"), mode: "eager" } as const;
    const list = collected(
      ["acme/fs", { ...group("fs", []), tools: [read] }],
      [
        "acme/pdf",
        { ...group("pdf", []), tools: [{ ...read, tool: "pdf", description: "Reads PDFs." }] },
      ],
    );
    const { registrations } = registrationsOf(list, [entry("acme/fs/read")]);
    const on = [plugin("acme/fs"), plugin("acme/pdf")];
    expect(
      offered(registrations, on).flatMap(({ tools }) =>
        tools.map(({ tool, description }) => [tool, description]),
      ),
    ).toStrictEqual([
      ["read", "Runs acme/fs/read."],
      ["pdf", "Reads PDFs."],
    ]);
    expect(
      registryOf(registrations, on, offered(registrations, on)).registry.tools.map(
        ({ tool, description }) => [tool, description],
      ),
    ).toStrictEqual([
      ["pdf", "Reads PDFs."],
      ["read", "Runs acme/fs/read."],
    ]);
  });

  it("refuses a name more than one tool registers, naming the plugins with pico's own first then by name, a plugin once however often it registers the name, and a plugin alone that registers it twice", () => {
    const list = collected(
      [
        "acme/notes",
        group("notes", [
          ["read", "acme/notes/read"],
          ["note", "acme/notes/note"],
        ]),
        group("more", [["read", "acme/notes/again"]]),
      ],
      ["pico/files-tools", group("files", [["read", "pico/files-tools/read"]])],
      [
        "zed/tools",
        group("zed", [
          ["read", "zed/tools/read"],
          ["note", "zed/tools/note"],
        ]),
      ],
      [
        "acme/solo",
        group("solo", [
          ["ls", "acme/solo/ls"],
          ["ls", "acme/solo/ls2"],
        ]),
      ],
      [
        "acme/split",
        group("first", [["cat", "acme/split/cat"]]),
        group("second", [["cat", "acme/split/cat2"]]),
      ],
    );
    expect(registrationsOf(list, catalogFor(list)).problems).toStrictEqual([
      { plugins: ["acme/split"], message: 'tool "cat" is in acme/split more than once' },
      { plugins: ["acme/solo"], message: 'tool "ls" is in acme/solo more than once' },
      {
        plugins: ["acme/notes", "zed/tools"],
        message: 'tool "note" is in both acme/notes and zed/tools',
      },
      {
        plugins: ["pico/files-tools", "acme/notes", "zed/tools"],
        message: 'tool "read" is in pico/files-tools, acme/notes and zed/tools',
      },
    ]);
  });

  it("takes tool_search and tool_run as pico/tools' own names, a conflict with the plugin that registers one", () => {
    const list = collected([
      "acme/search",
      group("search", [
        ["tool_search", "acme/search/run"],
        ["tool_run", "acme/search/run"],
      ]),
    ]);
    expect(registrationsOf(list, catalogFor(list)).problems).toStrictEqual([
      {
        plugins: ["pico/tools", "acme/search"],
        message: 'tool "tool_run" is in both pico/tools and acme/search',
      },
      {
        plugins: ["pico/tools", "acme/search"],
        message: 'tool "tool_search" is in both pico/tools and acme/search',
      },
    ]);
  });

  it("counts only a tool that is registered: not one left out for a missing action, a stream action or an invalid name", () => {
    const list = collected(
      [
        "acme/a",
        group("a", [
          ["read", "acme/a/read"],
          ["gone", "acme/a/gone"],
          ["watch", "acme/a/watch"],
          ["bad name", "acme/a/bad"],
        ]),
      ],
      [
        "acme/b",
        group("b", [
          ["read", "acme/b/read"],
          ["gone", "acme/b/gone"],
          ["watch", "acme/b/watch"],
          ["bad name", "acme/b/bad"],
        ]),
      ],
    );
    const catalog = [
      entry("acme/a/read"),
      entry("acme/b/read"),
      entry("acme/a/watch", true),
      entry("acme/b/watch", true),
      entry("acme/a/bad"),
      entry("acme/b/bad"),
    ];
    const { problems, warnings } = registrationsOf(list, catalog);
    expect(problems).toStrictEqual([
      { plugins: ["acme/a", "acme/b"], message: 'tool "read" is in both acme/a and acme/b' },
    ]);
    expect(warnings).toStrictEqual([
      "the tool bad name of the group a of acme/a is left out: it is not a valid tool name",
      "the tool bad name of the group b of acme/b is left out: it is not a valid tool name",
      "the tool gone of the group a of acme/a is left out: no plugin defines its action acme/a/gone",
      "the tool gone of the group b of acme/b is left out: no plugin defines its action acme/b/gone",
      "the tool watch of the group a of acme/a is left out: its action acme/a/watch is a stream, which a tool cannot call",
      "the tool watch of the group b of acme/b is left out: its action acme/b/watch is a stream, which a tool cannot call",
    ]);
  });

  it("keeps a resume action that exists, and keeps the tool without it, with a warning, when no plugin defines it or it is a stream", () => {
    const tools = ["ok", "gone", "watch"].map((tool) => ({
      tool,
      action: ActionName.make("acme/fs/read"),
      resume: ActionName.make(`acme/fs/${tool === "ok" ? "read" : tool}`),
      mode: "eager" as const,
    }));
    const { registrations, warnings } = registrationsOf(
      [{ plugin: plugin("acme/fs"), groups: [{ group: "fs", description: "Files.", tools }] }],
      [entry("acme/fs/read"), entry("acme/fs/watch", true)],
    );
    expect(
      registrations
        .map(({ tool: { tool, resume } }) => [tool, resume])
        .toSorted((a, b) => String(a[0]).localeCompare(String(b[0]))),
    ).toStrictEqual([
      ["gone", undefined],
      ["ok", "acme/fs/read"],
      ["watch", undefined],
    ]);
    expect(warnings).toStrictEqual([
      "the tool gone of the group fs has no resume: no plugin defines its resume action acme/fs/gone",
      "the tool watch of the group fs has no resume: its resume action acme/fs/watch is a stream, which a tool cannot call",
    ]);
  });
});

describe("the registry of a session", () => {
  const list = collected(
    [
      "acme/fs",
      group("files", [
        ["read", "acme/fs/read"],
        ["write", "acme/fs/write"],
      ]),
    ],
    [
      "acme/mail",
      group("files", [["send", "acme/mail/send"]]),
      group("mail", [["list", "acme/mail/list"]]),
    ],
    ["acme/off", group("off", [["off_tool", "acme/off/run"]])],
  );
  const { registrations } = registrationsOf(list, catalogFor(list));
  const on = [plugin("acme/fs"), plugin("acme/mail")];

  it("keeps the registered groups, two with one name apart and unrenamed, whatever order the plugins registered in", () => {
    const shape = (all: typeof registrations) =>
      registryOf(all, on, offered(all, on)).registry.groups.map(({ group, tools }) => [
        group,
        tools.map(({ tool }) => tool),
      ]);
    const expected = [
      ["files", ["read", "write"]],
      ["files", ["send"]],
      ["mail", ["list"]],
    ];
    expect(shape(registrations)).toStrictEqual(expected);
    const reversed = registrationsOf(
      [...list].toReversed().map((one) => ({ ...one, groups: one.groups.toReversed() })),
      catalogFor(list),
    ).registrations;
    expect(shape(reversed)).toStrictEqual(expected);
    const groupsOffered = (all: typeof registrations) =>
      offered(all, on).map(({ group, tools }) => [group, tools.map(({ tool }) => tool)]);
    expect(groupsOffered(registrations).flatMap(([, names]) => names)).not.toContain("off_tool");
  });

  it("takes back only whether a tool is there and its description, from the tools of the plugins that are on, and ignores any other name with a warning", () => {
    const given = offered(registrations, on);
    const [files, ...rest] = given;
    const returned: ReadonlyArray<ToolGroup> = [
      {
        ...(files as ToolGroup),
        group: "other",
        description: "Other.",
        tools: [
          {
            tool: "read",
            action: ActionName.make("acme/fs/write"),
            mode: "eager",
            context: ["cwd"],
            resume: ActionName.make("acme/fs/write"),
            description: "Reads files.",
          },
          { tool: "write", action: ActionName.make("acme/fs/write"), mode: "eager" },
        ],
      },
      {
        group: "extra",
        description: "Extra.",
        tools: [
          { tool: "off_tool", action: ActionName.make("acme/off/run"), mode: "eager" },
          { tool: "unknown", action: ActionName.make("acme/fs/read"), mode: "eager" },
        ],
      },
    ];
    expect(rest.length).toBe(2);
    const { registry, warnings } = registryOf(registrations, on, returned);
    expect(
      registry.tools.map(({ tool, action, mode, group, context, resume, description }) => ({
        tool,
        action,
        mode,
        group,
        context,
        resume,
        description,
      })),
    ).toStrictEqual([
      {
        tool: "read",
        action: "acme/fs/read",
        mode: "deferred",
        group: "files",
        context: [],
        resume: undefined,
        description: "Reads files.",
      },
      {
        tool: "write",
        action: "acme/fs/write",
        mode: "deferred",
        group: "files",
        context: [],
        resume: undefined,
        description: "Runs acme/fs/write.",
      },
    ]);
    expect(registry.groups.map(({ group, description }) => [group, description])).toStrictEqual([
      ["files", "The files tools."],
    ]);
    expect(warnings).toStrictEqual([
      "the tool off_tool is left out: no plugin that is on for the session registered it",
      "the tool unknown is left out: no plugin that is on for the session registered it",
    ]);
  });
});
