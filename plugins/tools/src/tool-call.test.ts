import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import { ActionName, Actions, Decision, Hooks, KernelApi, Plugin } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { called, resultsIn, said, systemIn } from "@usepico/pi-providers/testing";
import {
  ask,
  KitApi,
  kitPlugin,
  kinds,
  mailPlugin,
  runEnds,
  S1,
  slowFor,
  TodoApi,
  todoPlugin,
  toolResults,
  until,
  untilSleeping,
  warningsInto,
  withKernel,
} from "../test/tools.ts";

const run = (id: string, name: string, args: unknown) => called(id, "tool_run", { name, args });

// acme/audit keeps the text of each result it sees in filter, where a plugin may change one, and its
// name puts it before pico/tools among the handlers of a stage.
const audit = (texts: Array<string | undefined>) =>
  Plugin.define(Plugin.api("acme/audit", {}), {
    setup: () =>
      Hooks.on(
        LoopApi.hooks["tool-call"],
        (value) => Effect.sync(() => (texts.push(value.result?.text), value)),
        { stage: "filter" },
      ),
  });

describe("a model call to a tool", () => {
  it.effect(
    "answers the calls of one reply in their order and writes a tool-result for each before the next request",
    () =>
      Effect.gen(function* () {
        const texts: Array<string | undefined> = [];
        const { result: entries, bodies } = yield* withKernel(
          [
            [called("call_1", "todo_add", { title: "买墨盒" }), called("call_2", "todo_list", {})],
            [said("加好了")],
          ],
          [todoPlugin().definition, audit(texts)],
          Effect.andThen(ask("加个待办：买墨盒，再列出来"), until(S1, runEnds(1))),
        );
        const sent = [
          { call: "call_1", failed: false, text: '{"id":1}' },
          { call: "call_2", failed: false, text: "1. 买墨盒" },
        ];
        expect(kinds(entries).slice(3)).toStrictEqual([
          "model-result",
          "tool-result",
          "tool-result",
          "model-result",
          "run-end",
        ]);
        expect(toolResults(entries)).toStrictEqual([
          { ...sent[0], action: "acme/todo/add", output: { id: 1 } },
          { ...sent[1], action: "acme/todo/list" },
        ]);
        expect(bodies).toHaveLength(2);
        expect(resultsIn(bodies[1])).toStrictEqual(sent);
        expect(texts).toStrictEqual(sent.map(({ text }) => text));
      }).pipe(Effect.scoped),
  );

  it.effect(
    "tool_run runs an eager or a deferred tool, a string output is answered as it is and any other as JSON, and an unknown name gets the 3 closest names",
    () =>
      Effect.gen(function* () {
        const { result: entries } = yield* withKernel(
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
          {
            call: "call_1",
            failed: false,
            text: '{"id":1}',
            action: "acme/todo/add",
            output: { id: 1 },
          },
          { call: "call_2", failed: false, text: "1. 买墨盒", action: "acme/todo/list" },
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
          {
            more: Hooks.on(
              KernelApi.hooks["action-call"],
              (value) =>
                Effect.succeed(
                  value.call.action === TodoApi.actions.archive.name
                    ? { call: value.call, decision: Decision.block("archiving is off") }
                    : value,
                ),
              { stage: "extend" },
            ),
          },
        );
        const [invalid, timedOut, denied] = toolResults(entries);
        expect(invalid).toStrictEqual({
          call: "call_1",
          failed: true,
          text: 'todo_add (acme/todo/add) invalid: invalid input for acme/todo/add: Missing key at ["title"]',
          action: "acme/todo/add",
        });
        expect([timedOut, denied]).toStrictEqual([
          {
            call: "call_2",
            failed: true,
            text: "kit_hang (acme/kit/hang) timeout: acme/kit/hang timed out after 5s",
            action: "acme/kit/hang",
          },
          {
            call: "call_3",
            failed: true,
            text: "todo_archive (acme/todo/archive) denied: archiving is off",
            action: "acme/todo/archive",
          },
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect("an interrupt stops the tool's action and writes no tool-result", () =>
    Effect.gen(function* () {
      const kit = yield* kitPlugin([
        {
          group: "kit",
          description: "Odd jobs.",
          tools: [{ tool: "kit_hang", action: KitApi.actions.hang.name, mode: "eager" }],
        },
      ]);
      const { result: entries } = yield* withKernel(
        [[called("call_1", "kit_hang", {})]],
        [kit.definition],
        Effect.gen(function* () {
          yield* ask("等一下");
          yield* Deferred.await(kit.hanging);
          yield* Actions.call(LoopApi.actions.interrupt, { session: S1 });
          yield* Deferred.await(kit.stopped);
          return yield* until(S1, runEnds(1));
        }),
      );
      expect(kinds(entries).slice(3)).toStrictEqual(["model-result", "run-end"]);
      expect(entries.at(-1)?.data).toStrictEqual({ _tag: "Interrupted" });
    }).pipe(Effect.scoped),
  );
});

describe("the tool-call hook", () => {
  it.effect("leaves a result an earlier handler set as it is, and runs no action", () =>
    Effect.gen(function* () {
      const todo = todoPlugin();
      const { result: entries } = yield* withKernel(
        [[called("call_1", "todo_add", { title: "买墨盒" })], [said("好")]],
        [todo.definition],
        Effect.andThen(ask("加个待办：买墨盒"), until(S1, runEnds(1))),
        {
          more: Hooks.on(
            LoopApi.hooks["tool-call"],
            (value) =>
              Effect.succeed({ ...value, result: { failed: false, text: "test/ui ran it" } }),
            { stage: "init" },
          ),
        },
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
        [[called("call_1", "kit_slow", {})], [said("好")]],
        [kit.definition],
        Effect.gen(function* () {
          yield* ask("慢慢来");
          yield* untilSleeping(slowFor);
          yield* TestClock.adjust(slowFor);
          return yield* until(S1, runEnds(1));
        }),
      );
      expect(toolResults(entries)).toStrictEqual([
        { call: "call_1", failed: false, text: "done", action: "acme/kit/slow" },
      ]);
    }).pipe(Effect.scoped),
  );
});

describe("tools that are left out", () => {
  it.effect(
    "keeps the names of tools and groups as registered, also for two groups with one name, leaves out a tool with no action, a stream action or an invalid name, with a warning each, and answers a call to a tool that is left out as unknown",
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
              { tool: "bad name!", action: KitApi.actions.count.name, mode: "deferred" },
            ],
          },
        ]);
        const { result: entries, bodies } = yield* withKernel(
          [
            [called("call_1", "kit_watch", {}), run("call_2", "kit_count", { text: "a b c" })],
            [said("好")],
          ],
          [
            todoPlugin([
              {
                group: "inbox",
                description: "Tracks the user's todos.",
                tools: [
                  { tool: "todo_list", action: TodoApi.actions.list.name, mode: "deferred" },
                  {
                    tool: "todo_gone",
                    action: ActionName.make("acme/todo/gone"),
                    mode: "deferred",
                  },
                ],
              },
            ]).definition,
            mailPlugin(),
            kit.definition,
          ],
          Effect.andThen(ask("看看收件箱"), until(S1, runEnds(1))),
        ).pipe(Effect.provide(warningsInto(warnings)));
        expect(toolResults(entries)).toStrictEqual([
          { call: "call_1", failed: true, text: "no plugin ran the tool kit_watch" },
          { call: "call_2", failed: false, text: "3", output: 3, action: "acme/kit/count" },
        ]);
        expect(systemIn(bodies[0])).toStrictEqual([
          [
            "Deferred tools (tool_search finds, tool_run calls):",
            "- inbox (kit_count): Odd jobs.",
            "- inbox (todo_list): Tracks the user's todos.",
            "- mail (mail_archive, mail_list, mail_send): Reads and sends the user's mail.",
          ].join("\n"),
        ]);
        expect(warnings.toSorted()).toStrictEqual([
          "the tool bad name! of the group inbox of acme/kit is left out: it is not a valid tool name",
          "the tool kit_watch of the group inbox of acme/kit is left out: its action acme/kit/watch is a stream, which a tool cannot call",
          "the tool todo_gone of the group inbox of acme/todo is left out: no plugin defines its action acme/todo/gone",
        ]);
      }).pipe(Effect.scoped),
  );
});
