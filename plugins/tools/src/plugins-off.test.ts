import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Actions, Hooks } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { called, said, toolNamesIn } from "@usepico/pi/testing";
import { ToolsApi } from "@usepico/tools/api";
import {
  ask,
  mailPlugin,
  runEnds,
  S1,
  TodoApi,
  todoPlugin,
  toolResults,
  until,
  withKernel,
} from "../test/tools.ts";

const where = { session: S1, cwd: "/tmp/w" };

const failureOf = <A, E extends { readonly message: string }, R>(call: Effect.Effect<A, E, R>) =>
  Effect.map(Effect.result(call), (result) =>
    result._tag === "Failure" ? result.failure.message : "answered",
  );

describe("the tools of a plugin that is off for a session", () => {
  it.effect(
    "are not in its requests, do not run when its model calls them, and are unknown to run and search, while another plugin's tools stay",
    () =>
      Effect.gen(function* () {
        const { definition, titles } = todoPlugin();
        const { result, bodies } = yield* withKernel(
          [[called("call_1", "todo_add", { title: "买纸" })], [said("好")]],
          [definition, mailPlugin()],
          Effect.gen(function* () {
            yield* ask("记一下");
            const entries = yield* until(S1, runEnds(1));
            const found = yield* Actions.call(ToolsApi.actions.search, {
              ...where,
              query: "archive",
            });
            return {
              results: toolResults(entries),
              found: found.map(({ name }) => name),
              run: yield* failureOf(
                Actions.call(ToolsApi.actions.run, {
                  ...where,
                  name: "todo_add",
                  input: { title: "买纸" },
                }),
              ),
            };
          }),
          {
            more: Hooks.on(
              LoopApi.hooks.off,
              (value) => Effect.succeed({ ...value, plugins: [...value.plugins, TodoApi.name] }),
              { stage: "extend" },
            ),
          },
        );
        expect(toolNamesIn(bodies[0])).toStrictEqual(["tool_search", "tool_run"]);
        expect(result).toStrictEqual({
          results: [{ call: "call_1", failed: true, text: expect.stringContaining("todo_add") }],
          found: ["mail_archive"],
          run: expect.stringContaining("todo_add"),
        });
        expect(titles).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect("stay hidden with every other tool when the off hook fails: run and search fail", () =>
    Effect.gen(function* () {
      const { definition, titles } = todoPlugin();
      const { result } = yield* withKernel(
        [],
        [definition],
        Effect.all([
          failureOf(
            Actions.call(ToolsApi.actions.run, {
              ...where,
              name: "todo_add",
              input: { title: "买纸" },
            }),
          ),
          failureOf(Actions.call(ToolsApi.actions.search, { ...where, query: "todo" })),
        ]),
        {
          more: Hooks.on(LoopApi.hooks.off, () => Effect.fail("the disk is full"), {
            stage: "extend",
          }),
        },
      );
      const failed = expect.stringContaining("the hook pico/loop/off failed");
      expect(result).toStrictEqual([failed, failed]);
      expect(titles).toStrictEqual([]);
    }).pipe(Effect.scoped),
  );
});
