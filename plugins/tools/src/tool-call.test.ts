import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import { ActionName, Decision, Hooks, KernelApi } from "@pico/kernel-api";
import { LoopApi } from "@pico/plugin-loop/api";
import { ToolsApi } from "@pico/plugin-tools/api";
import { called, resultsIn, said, systemIn } from "../test/fake-anthropic.ts";
import {
  ask,
  dataDir,
  KitApi,
  kitPlugin,
  kinds,
  MailApi,
  mailPlugin,
  runEnds,
  S1,
  TodoApi,
  todoPlugin,
  toolResults,
  until,
  untilSleeping,
  warningsInto,
  withKernel,
} from "../test/tools.ts";

const run = (id: string, name: string, args: unknown) => called(id, "tool_run", { name, args });

describe("a model call to a tool", () => {
  it.effect(
    "runs an eager tool's action, writes its output as the call's tool-result, and the next request carries it",
    () =>
      Effect.gen(function* () {
        const todo = todoPlugin();
        const { result: entries, bodies } = yield* withKernel(
          yield* dataDir,
          [[called("call_1", "todo_add", { title: "买墨盒" })], [said("加好了")]],
          [todo.definition],
          Effect.andThen(ask("加个待办：买墨盒"), until(S1, runEnds(1))),
        );
        expect(todo.titles).toStrictEqual(["买墨盒"]);
        expect(kinds(entries).slice(3)).toStrictEqual([
          "model-result",
          "tool-result",
          "model-result",
          "run-end",
        ]);
        expect(toolResults(entries)).toStrictEqual([
          { call: "call_1", failed: false, text: '{"id":1}' },
        ]);
        expect(resultsIn(bodies[1])).toStrictEqual([
          { call: "call_1", failed: false, text: '{"id":1}' },
        ]);
        expect(entries.at(-1)?.data).toStrictEqual({ _tag: "Done" });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "tool_run runs an eager or a deferred tool, a string output is answered as it is and any other as JSON, and an unknown name gets the 3 closest names",
    () =>
      Effect.gen(function* () {
        const { result: entries } = yield* withKernel(
          yield* dataDir,
          [
            [
              run("call_1", "todo_add", { title: "买墨盒" }),
              run("call_2", "todo_list", {}),
              run("call_3", "todo_lst", {}),
              called("call_4", "todo_lst", {}),
              called("call_5", "tool_run", { args: {} }),
            ],
            [said("好")],
          ],
          [todoPlugin().definition, mailPlugin()],
          Effect.andThen(ask("加个待办：买墨盒"), until(S1, runEnds(1))),
        );
        const [add, list, unknown, direct, invalid] = toolResults(entries);
        expect([add, list, unknown, direct]).toStrictEqual([
          { call: "call_1", failed: false, text: '{"id":1}' },
          { call: "call_2", failed: false, text: "1. 买墨盒" },
          {
            call: "call_3",
            failed: true,
            text: "No tool todo_lst. Closest: todo_list, todo_add, mail_list",
          },
          { call: "call_4", failed: true, text: "no plugin ran the tool todo_lst" },
        ]);
        expect(invalid).toStrictEqual({
          call: "call_5",
          failed: true,
          text: 'tool_run invalid: Missing key\n  at ["name"]',
        });
        expect(entries.at(-1)?.data).toStrictEqual({ _tag: "Done" });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "answers an action's failure as failed with the tool, the action, the code and the kernel's message: invalid input, a timeout, and a call the action-call hook blocks",
    () =>
      Effect.gen(function* () {
        const kit = yield* kitPlugin([
          {
            group: "kit",
            description: "Odd jobs.",
            tools: [{ tool: "kit_hang", action: KitApi.actions.hang.name, mode: "deferred" }],
          },
        ]);
        const { result: entries } = yield* withKernel(
          yield* dataDir,
          [
            [
              called("call_1", "todo_add", {}),
              run("call_2", "kit_hang", {}),
              run("call_3", "todo_archive", {}),
            ],
            [said("好")],
          ],
          [todoPlugin().definition, kit.definition],
          Effect.gen(function* () {
            yield* ask("整理待办");
            yield* Deferred.await(kit.hanging);
            yield* untilSleeping(5000);
            yield* TestClock.adjust(5000);
            return yield* until(S1, runEnds(1));
          }),
          Hooks.on(KernelApi.hooks["action-call"], (value) =>
            Effect.succeed(
              value.call.action === TodoApi.actions.archive.name
                ? { call: value.call, decision: Decision.block("archiving is off") }
                : value,
            ),
          ),
        );
        const [invalid, timedOut, denied] = toolResults(entries);
        expect(invalid).toStrictEqual({
          call: "call_1",
          failed: true,
          text: 'todo_add (acme/todo/add) invalid: invalid input for acme/todo/add: Missing key at ["title"]',
        });
        expect([timedOut, denied]).toStrictEqual([
          {
            call: "call_2",
            failed: true,
            text: "kit_hang (acme/kit/hang) timeout: acme/kit/hang timed out after 5s",
          },
          {
            call: "call_3",
            failed: true,
            text: "todo_archive (acme/todo/archive) denied: archiving is off",
          },
        ]);
      }).pipe(Effect.scoped),
  );
});

describe("the tool-call hook", () => {
  it.effect("leaves a result an earlier handler set as it is, and runs no action", () =>
    Effect.gen(function* () {
      const todo = todoPlugin();
      const { result: entries } = yield* withKernel(
        yield* dataDir,
        [[called("call_1", "todo_add", { title: "买墨盒" })], [said("好")]],
        [todo.definition],
        Effect.andThen(ask("加个待办：买墨盒"), until(S1, runEnds(1))),
        Hooks.on(
          LoopApi.hooks["tool-call"],
          (value) =>
            Effect.succeed({ ...value, result: { failed: false, text: "test/ui ran it" } }),
          { before: [ToolsApi.name] },
        ),
      );
      expect(todo.titles).toStrictEqual([]);
      expect(toolResults(entries)).toStrictEqual([
        { call: "call_1", failed: false, text: "test/ui ran it" },
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect("waits for an action that runs longer than a hook handler's usual 10 seconds", () =>
    Effect.gen(function* () {
      const kit = yield* kitPlugin([
        {
          group: "kit",
          description: "Odd jobs.",
          tools: [{ tool: "kit_slow", action: KitApi.actions.slow.name, mode: "eager" }],
        },
      ]);
      const { result: entries } = yield* withKernel(
        yield* dataDir,
        [[called("call_1", "kit_slow", {})], [said("好")]],
        [kit.definition],
        Effect.gen(function* () {
          yield* ask("慢慢来");
          yield* untilSleeping(20_000);
          yield* TestClock.adjust(20_000);
          return yield* until(S1, runEnds(1));
        }),
      );
      expect(toolResults(entries)).toStrictEqual([{ call: "call_1", failed: false, text: "done" }]);
    }).pipe(Effect.scoped),
  );
});

describe("names that clash", () => {
  it.effect(
    "renames clashing tools and groups after their actions, leaves out a tool with no action or a stream action, logs each warning once, and answers a call to an old name with the new names",
    () =>
      Effect.gen(function* () {
        const warnings: Array<string> = [];
        const kit = yield* kitPlugin([
          {
            group: "inbox",
            description: "Odd jobs.",
            tools: [
              { tool: "kit_watch", action: KitApi.actions.watch.name, mode: "deferred" },
              { tool: "kit_count", action: KitApi.actions.count.name, mode: "deferred" },
            ],
          },
        ]);
        const { result: entries, bodies } = yield* withKernel(
          yield* dataDir,
          [
            [
              called("call_1", "list", {}),
              run("call_2", "list", {}),
              run("call_3", "acme_mail_list", {}),
            ],
            [said("好")],
          ],
          [
            todoPlugin([
              {
                group: "inbox",
                description: "Tracks the user's todos.",
                tools: [
                  { tool: "list", action: TodoApi.actions.list.name, mode: "deferred" },
                  {
                    tool: "todo_gone",
                    action: ActionName.make("acme/todo/gone"),
                    mode: "deferred",
                  },
                ],
              },
            ]).definition,
            mailPlugin([
              {
                group: "mail",
                description: "Reads the user's mail.",
                tools: [{ tool: "list", action: MailApi.actions.list.name, mode: "deferred" }],
              },
            ]),
            kit.definition,
          ],
          Effect.andThen(ask("看看收件箱"), until(S1, runEnds(1))),
        ).pipe(Effect.provide(warningsInto(warnings)));
        const renamed =
          "list was renamed: acme_mail_list (acme/mail/list), acme_todo_list (acme/todo/list)";
        expect(toolResults(entries)).toStrictEqual([
          { call: "call_1", failed: true, text: renamed },
          { call: "call_2", failed: true, text: renamed },
          { call: "call_3", failed: false, text: "no threads" },
        ]);
        expect(systemIn(bodies[0])).toStrictEqual([
          [
            "Deferred tools (tool_search finds, tool_run calls):",
            "- inbox_1 (kit_count): Odd jobs.",
            "- inbox_2 (acme_todo_list): Tracks the user's todos.",
            "- mail (acme_mail_list): Reads the user's mail.",
          ].join("\n"),
        ]);
        expect(warnings.toSorted()).toStrictEqual([
          "the group inbox of acme/kit/count is renamed inbox_1: 2 groups have this name",
          "the group inbox of acme/todo/list is renamed inbox_2: 2 groups have this name",
          "the tool kit_watch of the group inbox is left out: its action acme/kit/watch is a stream, which a tool cannot call",
          "the tool list of acme/mail/list is renamed acme_mail_list: 2 tools have this name",
          "the tool list of acme/todo/list is renamed acme_todo_list: 2 tools have this name",
          "the tool todo_gone of the group inbox is left out: no plugin defines its action acme/todo/gone",
        ]);
      }).pipe(Effect.scoped),
  );
});
