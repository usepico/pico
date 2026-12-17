import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Hooks, Plugin } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { type Tool, ToolName } from "@usepico/models/api";
import { ToolsApi } from "@usepico/tools/api";
import { called, said, systemIn, toolNamesIn } from "../test/fake-anthropic.ts";
import {
  ask,
  dataDir,
  KitApi,
  kitPlugin,
  mailPlugin,
  runEnds,
  S1,
  TodoApi,
  todoPlugin,
  until,
  withKernel,
} from "../test/tools.ts";

type Request = typeof LoopApi.hooks.request.value.Type;

const lpstat: Tool = {
  name: ToolName.make("lpstat"),
  description: "Show printer status.",
  input: { type: "object" },
};

const todoAdd = {
  name: "todo_add",
  description: "Add a todo with this title.",
  input: {
    type: "object",
    properties: { title: { type: "string" } },
    required: ["title"],
    additionalProperties: false,
  },
};

// test/ui adds a system part and a tool in init, before pico/tools runs in extend, and keeps each
// request in check, after every other handler.
const around = (seen: Array<Request>) =>
  Effect.andThen(
    Hooks.on(
      LoopApi.hooks.request,
      (request) =>
        Effect.succeed({
          ...request,
          system: [...request.system, { priority: 0, text: "Be brief." }],
          tools: [...request.tools, lpstat],
        }),
      { stage: "init" },
    ),
    Hooks.on(LoopApi.hooks.request, (request) => Effect.sync(() => (seen.push(request), request)), {
      stage: "check",
    }),
  );

describe("the request pico/tools sends", () => {
  it.effect(
    "adds each eager tool with its action's description and input schema, and tool_search, tool_run and a part listing the groups of deferred tools, after what an earlier handler added",
    () =>
      Effect.gen(function* () {
        const seen: Array<Request> = [];
        const kit = yield* kitPlugin([
          {
            group: "kit",
            description: "Odd jobs.",
            tools: [{ tool: "count", action: KitApi.actions.count.name, mode: "eager" }],
          },
        ]);
        const { bodies } = yield* withKernel(
          yield* dataDir,
          [[said("好")]],
          [todoPlugin().definition, mailPlugin(), kit.definition],
          Effect.andThen(ask("有什么工具"), until(S1, runEnds(1))),
          around(seen),
        );
        expect(seen.map(({ system }) => system)).toStrictEqual([
          [
            { priority: 0, text: "Be brief." },
            {
              priority: 300,
              text: [
                "Deferred tools (tool_search finds, tool_run calls):",
                "- mail (mail_archive, mail_list, mail_send): Reads and sends the user's mail.",
                "- todo (todo_archive, todo_list): Tracks the user's todos.",
              ].join("\n"),
            },
          ],
        ]);
        expect(seen[0]?.tools).toStrictEqual([
          lpstat,
          {
            name: "count",
            description: "Count the words in a text.",
            input: {
              type: "object",
              properties: {
                text: { type: "string" },
                words: {
                  type: "integer",
                  minimum: Number.MIN_SAFE_INTEGER,
                  maximum: Number.MAX_SAFE_INTEGER,
                },
              },
              required: ["text"],
              additionalProperties: false,
            },
          },
          todoAdd,
          {
            name: "tool_search",
            description: "Search deferred tools. Returns up to 5, each with its input schema.",
            input: {
              type: "object",
              properties: { query: { type: "string" } },
              required: ["query"],
            },
          },
          {
            name: "tool_run",
            description: "Run a tool by name.",
            input: {
              type: "object",
              properties: {
                name: { type: "string" },
                args: { type: "object", additionalProperties: true },
              },
              required: ["name", "args"],
            },
          },
        ]);
        expect(toolNamesIn(bodies[0])).toStrictEqual([
          "lpstat",
          "count",
          "todo_add",
          "tool_search",
          "tool_run",
        ]);
        expect(systemIn(bodies[0])).toStrictEqual(seen[0]?.system.map(({ text }) => text));
      }).pipe(Effect.scoped),
  );

  it.effect("adds neither tool_search, tool_run nor the part when no tool is deferred", () =>
    Effect.gen(function* () {
      const seen: Array<Request> = [];
      yield* withKernel(
        yield* dataDir,
        [[said("好")]],
        [
          todoPlugin([
            {
              group: "todo",
              description: "Tracks the user's todos.",
              tools: [{ tool: "todo_add", action: TodoApi.actions.add.name, mode: "eager" }],
            },
          ]).definition,
        ],
        Effect.andThen(ask("有什么工具"), until(S1, runEnds(1))),
        around(seen),
      );
      expect(seen.map(({ system, tools }) => ({ system, tools }))).toStrictEqual([
        { system: [{ priority: 0, text: "Be brief." }], tools: [lpstat, todoAdd] },
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "leaves out a group that a filter handler of expose drops, though the handler's plugin name sorts before the plugin that appended it",
    () =>
      Effect.gen(function* () {
        const block = Plugin.define(Plugin.api("acme/block", {}), {
          setup: () =>
            Hooks.on(
              ToolsApi.hooks.expose,
              (exposed) =>
                Effect.succeed({
                  ...exposed,
                  groups: exposed.groups.filter(({ group }) => group !== "mail"),
                }),
              { stage: "filter" },
            ),
        });
        const { bodies } = yield* withKernel(
          yield* dataDir,
          [[said("好")]],
          [block, todoPlugin().definition, mailPlugin()],
          Effect.andThen(ask("有什么工具"), until(S1, runEnds(1))),
        );
        expect(toolNamesIn(bodies[0])).toStrictEqual(["todo_add", "tool_search", "tool_run"]);
        expect(systemIn(bodies[0])).toStrictEqual([
          [
            "Deferred tools (tool_search finds, tool_run calls):",
            "- todo (todo_archive, todo_list): Tracks the user's todos.",
          ].join("\n"),
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect("runs expose with the session and cwd of each model request and each tool call", () =>
    Effect.gen(function* () {
      const seen: Array<{ readonly session: string; readonly cwd: string }> = [];
      const watch = Plugin.define(Plugin.api("acme/watch", {}), {
        setup: () =>
          Hooks.on(
            ToolsApi.hooks.expose,
            (exposed) =>
              Effect.sync(() => {
                seen.push({ session: exposed.session, cwd: exposed.cwd });
                return exposed;
              }),
            { stage: "filter" },
          ),
      });
      yield* withKernel(
        yield* dataDir,
        [[called("call_1", "todo_add", { title: "买墨盒" })], [said("加好了")]],
        [watch, todoPlugin().definition],
        Effect.andThen(ask("加个待办：买墨盒", "/tmp/proj"), until(S1, runEnds(1))),
      );
      const where = { session: S1, cwd: "/tmp/proj" };
      expect(seen).toStrictEqual([where, where, where]);
    }).pipe(Effect.scoped),
  );

  it("describes expose with its value's fields and what extend and filter handlers do", () => {
    expect(ToolsApi.hooks.expose.description).toContain(
      "The value is the session, the session's working directory as cwd, and groups.",
    );
    expect(ToolsApi.hooks.expose.description).toContain(
      "Extend handlers append whole groups of their own tools; filter handlers may drop groups, or tools from a group.",
    );
  });
});
