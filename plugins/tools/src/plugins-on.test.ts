import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Actions, Hooks, type PluginName } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { fable } from "@usepico/models/testing";
import { called, said, systemIn, toolNamesIn } from "@usepico/pi-providers/testing";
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

const adding = [called("call_1", "todo_add", { title: "买纸" })];

// acme/todo, which also adds a system part to each request, and a plugins handler that takes out the
// plugins each of lookups lists in turn, then none.
const lookingUp = (...lookups: ReadonlyArray<ReadonlyArray<PluginName> | "fails">) => {
  const { definition, titles } = todoPlugin();
  let ran = 0;
  const talking: typeof definition = {
    ...definition,
    setup: () =>
      Effect.tap(definition.setup(), () =>
        Hooks.on(
          LoopApi.hooks.request,
          (request) =>
            Effect.succeed({
              ...request,
              system: [...request.system, { priority: 100, text: "Keep the todos." }],
            }),
          { stage: "extend" },
        ),
      ),
  };
  const more = Hooks.on(
    LoopApi.hooks.plugins,
    (value) =>
      Effect.suspend(() => {
        const takenOut = lookups[ran++] ?? [];
        return takenOut === "fails"
          ? Effect.fail("the disk is full")
          : Effect.succeed({
              ...value,
              plugins: value.plugins.filter((plugin) => !takenOut.includes(plugin)),
            });
      }),
    { stage: "filter" },
  );
  return { talking, titles, ran: () => ran, more };
};

describe("one lookup of the plugins that are on", () => {
  it.effect(
    "decides a plugin's system text and tools together in a render, which leaves it out",
    () =>
      Effect.gen(function* () {
        const { talking, ran, more } = lookingUp([TodoApi.name]);
        const { result } = yield* withKernel(
          [],
          [talking],
          Effect.gen(function* () {
            yield* Actions.call(LoopApi.actions.create, { id: S1, cwd: "/tmp/w", model: fable });
            return yield* Actions.call(LoopApi.actions.render, { session: S1 });
          }),
          { more },
        );
        expect(result).toStrictEqual({
          model: fable,
          system: [],
          tail: [],
          tools: [],
          messages: [],
          cacheKey: S1,
          through: expect.any(Number),
        });
        expect(ran()).toBe(1);
      }).pipe(Effect.scoped),
  );

  it.effect("decides a plugin's system text and tools together in the request a run sends", () =>
    Effect.gen(function* () {
      const { talking, ran, more } = lookingUp([TodoApi.name]);
      const { bodies } = yield* withKernel(
        [[said("好")]],
        [talking],
        Effect.andThen(ask("记一下"), until(S1, runEnds(1))),
        { more },
      );
      expect(bodies.map((body) => [systemIn(body), toolNamesIn(body)])).toStrictEqual([[[], []]]);
      expect(ran()).toBe(1);
    }).pipe(Effect.scoped),
  );

  it.effect("made for a tool call keeps the tool of a plugin it leaves out from running", () =>
    Effect.gen(function* () {
      const { talking, titles, ran, more } = lookingUp([], [TodoApi.name]);
      const { result, bodies } = yield* withKernel(
        [adding, [said("不行")]],
        [talking],
        Effect.andThen(ask("记一下"), until(S1, runEnds(1))),
        { more },
      );
      expect(bodies.map(toolNamesIn)).toStrictEqual([
        ["todo_add", "tool_search", "tool_run"],
        ["todo_add", "tool_search", "tool_run"],
      ]);
      expect(toolResults(result)).toStrictEqual([
        { call: "call_1", failed: true, text: expect.stringContaining("todo_add") },
      ]);
      expect(titles).toStrictEqual([]);
      expect(ran()).toBe(3);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "that fails ends the run Failed: before a request goes out when it is the request's, and before the tool runs when it is the call's",
    () =>
      Effect.gen(function* () {
        const running = ({ talking, more, titles, ran }: ReturnType<typeof lookingUp>) =>
          Effect.map(
            withKernel([adding], [talking], Effect.andThen(ask("记一下"), until(S1, runEnds(1))), {
              more,
            }),
            ({ result, bodies }) => ({
              end: result.at(-1)?.data,
              results: toolResults(result),
              requests: bodies.length,
              titles,
              ran: ran(),
            }),
          );
        const failed = {
          end: {
            _tag: "Failed",
            error:
              "the hook pico/loop/plugins failed, because the handler of test/ui failed; the details are in pico's log",
          },
          results: [],
          titles: [],
        };
        expect(yield* running(lookingUp("fails"))).toStrictEqual({
          ...failed,
          requests: 0,
          ran: 1,
        });
        expect(yield* running(lookingUp([], "fails"))).toStrictEqual({
          ...failed,
          requests: 1,
          ran: 2,
        });
      }).pipe(Effect.scoped),
  );
});

describe("the tools of a plugin that is off for a session", () => {
  it.effect(
    "are not in its requests, do not run when its model calls them, and are unknown to run and search, while another plugin's tools stay",
    () =>
      Effect.gen(function* () {
        const { definition, titles } = todoPlugin();
        const { result, bodies } = yield* withKernel(
          [adding, [said("好")]],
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
              LoopApi.hooks.plugins,
              (value) =>
                Effect.succeed({
                  ...value,
                  plugins: value.plugins.filter((plugin) => plugin !== TodoApi.name),
                }),
              { stage: "filter" },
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

  it.effect(
    "come from a plugin that is missing from plugins of the session-tools hook, which holds every other plugin that is on, for a request, a tool call, run and search",
    () =>
      Effect.gen(function* () {
        const seen: Array<ReadonlyArray<PluginName>> = [];
        const { result } = yield* withKernel(
          [adding, [said("好")]],
          [todoPlugin().definition, mailPlugin()],
          Effect.gen(function* () {
            yield* ask("记一下");
            yield* until(S1, runEnds(1));
            yield* Actions.call(ToolsApi.actions.search, { ...where, query: "archive" });
            yield* failureOf(
              Actions.call(ToolsApi.actions.run, { ...where, name: "todo_add", input: {} }),
            );
            return yield* Actions.call(LoopApi.actions["plugins-on"], { session: S1 });
          }),
          {
            more: Effect.andThen(
              Hooks.on(
                LoopApi.hooks.plugins,
                (value) =>
                  Effect.succeed({
                    ...value,
                    plugins: value.plugins.filter((plugin) => plugin !== TodoApi.name),
                  }),
                { stage: "filter" },
              ),
              Hooks.on(
                ToolsApi.hooks["session-tools"],
                (value) => Effect.sync(() => (seen.push(value.plugins), value)),
                { stage: "filter" },
              ),
            ),
          },
        );
        expect(result).not.toContain(TodoApi.name);
        expect(result).toStrictEqual(expect.arrayContaining([ToolsApi.name, "test/ui"]));
        // The run's two requests and its tool call, then search and run.
        expect(seen).toStrictEqual([result, result, result, result, result]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "stay hidden with every other tool when the plugins hook fails: run and search fail",
    () =>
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
            more: Hooks.on(LoopApi.hooks.plugins, () => Effect.fail("the disk is full"), {
              stage: "filter",
            }),
          },
        );
        const failed = expect.stringContaining("the hook pico/loop/plugins failed");
        expect(result).toStrictEqual([failed, failed]);
        expect(titles).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );
});
