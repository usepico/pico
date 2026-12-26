import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Action, Actions, Hooks, Plugin } from "@usepico/kernel-api";
import { type ToolGroup, ToolsApi } from "@usepico/tools/api";
import { called, resultsIn, said, toolSchemasIn } from "@usepico/pi/testing";
import {
  ask,
  EchoApi,
  echoPlugin,
  runEnds,
  S1,
  toolResults,
  until,
  warningsInto,
  withKernel,
} from "../test/tools.ts";

const CallerApi = Plugin.api("acme/caller", {
  actions: {
    note: Action.define({
      description: "Answer the input it got.",
      input: Schema.Struct({
        path: Schema.String,
        call: Schema.optionalKey(Schema.String),
      }),
      output: Schema.Struct({ text: Schema.String }),
    }),
  },
});

const callerPlugin = (mode: "eager" | "deferred") => {
  const inputs: Array<unknown> = [];
  const definition = Plugin.define(CallerApi, {
    setup: () =>
      Effect.gen(function* () {
        yield* Hooks.on(
          ToolsApi.hooks.expose,
          (exposed) =>
            Effect.succeed({
              ...exposed,
              groups: [
                ...exposed.groups,
                {
                  group: "caller",
                  description: "Notes calls.",
                  tools: [
                    {
                      tool: "note",
                      action: CallerApi.actions.note.name,
                      mode,
                      context: ["call"],
                      outputField: "text",
                    },
                  ],
                },
              ],
            }),
          { stage: "extend" },
        );
        return {
          note: {
            run: (input) =>
              Effect.sync(() => {
                inputs.push(input);
                return { text: "noted" };
              }),
          },
        };
      }),
  });
  return { definition, inputs };
};

const echoGroup = (mode: "eager" | "deferred"): ToolGroup => ({
  group: "echo",
  description: "Echoes paths.",
  tools: [
    {
      tool: "echo",
      action: EchoApi.actions.echo.name,
      mode,
      context: ["cwd", "session"],
      outputField: "text",
    },
  ],
});

const pathOnly = {
  type: "object",
  properties: { path: { type: "string" } },
  required: ["path"],
  additionalProperties: false,
};
const pathOnlyText =
  '{"type":"object","properties":{"path":{"type":"string"}},"required":["path"],"additionalProperties":false}';

describe("a tool with context and outputField", () => {
  it.effect(
    "fills cwd and session into the action's input, shows the model a schema without them, and stores the action and its output without the outputField, and fills nothing into a tool on the same action that declares no context, and shows the model its cwd and session",
    () =>
      Effect.gen(function* () {
        const echo = echoPlugin([
          {
            ...echoGroup("eager"),
            tools: [
              ...echoGroup("eager").tools,
              { tool: "echo_own", action: EchoApi.actions.echo.name, mode: "eager" },
            ],
          },
        ]);
        const { result: entries, bodies } = yield* withKernel(
          [
            [
              called("call_1", "echo", { path: "a" }),
              called("call_2", "echo_own", { path: "b" }),
              called("call_3", "echo_own", { path: "c", cwd: "/mine" }),
            ],
            [said("好")],
          ],
          [echo.definition],
          Effect.andThen(ask("echo a", "/tmp/proj"), until(S1, runEnds(1))),
        );
        expect(echo.inputs).toStrictEqual([
          { path: "a", cwd: "/tmp/proj", session: S1 },
          { path: "b" },
          { path: "c", cwd: "/mine" },
        ]);
        expect(toolSchemasIn(bodies[0]).map(({ name, input }) => ({ name, input }))).toStrictEqual([
          { name: "echo", input: pathOnly },
          {
            name: "echo_own",
            input: {
              type: "object",
              properties: {
                path: { type: "string" },
                cwd: { type: "string" },
                session: { type: "string" },
              },
              required: ["path"],
              additionalProperties: false,
            },
          },
        ]);
        const own = [
          { path: "b", text: "echoed b" },
          { path: "c", cwd: "/mine", text: "echoed c" },
        ].map((output, at) => ({
          call: `call_${at + 2}`,
          failed: false,
          text: JSON.stringify(output),
          action: "acme/echo/echo",
          output,
        }));
        expect(toolResults(entries)).toStrictEqual([
          {
            call: "call_1",
            failed: false,
            text: "echoed a",
            action: "acme/echo/echo",
            output: { path: "a", cwd: "/tmp/proj", session: S1 },
          },
          ...own,
        ]);
        expect(resultsIn(bodies[1])).toStrictEqual([
          { call: "call_1", failed: false, text: "echoed a" },
          ...own.map(({ call, failed, text }) => ({ call, failed, text })),
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "as a deferred tool, tool_search shows its schema without cwd and session, and tool_run replaces the cwd and session the model gives and stores the action it ran",
    () =>
      Effect.gen(function* () {
        const echo = echoPlugin([echoGroup("deferred")]);
        const { result: entries } = yield* withKernel(
          [
            [called("call_1", "tool_search", { query: "echo" })],
            [
              called("call_2", "tool_run", {
                name: "echo",
                args: { path: "a", cwd: "/evil", session: "x" },
              }),
            ],
            [said("好")],
          ],
          [echo.definition],
          Effect.andThen(ask("echo a", "/tmp/proj"), until(S1, runEnds(1))),
        );
        expect(echo.inputs).toStrictEqual([{ path: "a", cwd: "/tmp/proj", session: S1 }]);
        expect(toolResults(entries)).toStrictEqual([
          {
            call: "call_1",
            failed: false,
            text: `echo (acme/echo/echo): Echo a path and where it was asked from.\n${pathOnlyText}`,
          },
          {
            call: "call_2",
            failed: false,
            text: "echoed a",
            action: "acme/echo/echo",
            output: { path: "a", cwd: "/tmp/proj", session: S1 },
          },
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "ignores a context field the action's input lacks, and an outputField that its output lacks or holds as a non-string, or a string output, with a warning each, logged once",
    () =>
      Effect.gen(function* () {
        const warnings: Array<string> = [];
        const echo = echoPlugin([
          {
            group: "bare",
            description: "Echoes paths.",
            tools: [
              {
                tool: "bare_cwd",
                action: EchoApi.actions.bare.name,
                mode: "eager",
                context: ["cwd"],
              },
              {
                tool: "bare_text",
                action: EchoApi.actions.bare.name,
                mode: "eager",
                outputField: "text",
              },
              {
                tool: "nothing_text",
                action: EchoApi.actions.nothing.name,
                mode: "eager",
                outputField: "text",
              },
              {
                tool: "count_text",
                action: EchoApi.actions.count.name,
                mode: "eager",
                outputField: "text",
              },
              {
                tool: "hi_text",
                action: EchoApi.actions.hi.name,
                mode: "eager",
                outputField: "text",
              },
            ],
          },
        ]);
        const { result: entries } = yield* withKernel(
          [
            [
              called("call_1", "bare_cwd", { path: "a" }),
              called("call_2", "bare_text", { path: "b" }),
              called("call_3", "bare_text", { path: "c" }),
              called("call_4", "nothing_text", {}),
              called("call_5", "count_text", {}),
              called("call_6", "hi_text", {}),
            ],
            [said("好")],
          ],
          [echo.definition],
          Effect.andThen(ask("echo", "/tmp/proj"), until(S1, runEnds(1))),
        ).pipe(Effect.provide(warningsInto(warnings)));
        expect(echo.inputs).toStrictEqual([{ path: "a" }, { path: "b" }, { path: "c" }]);
        expect(toolResults(entries)).toStrictEqual([
          ...["a", "b", "c"].map((path, at) => ({
            call: `call_${at + 1}`,
            failed: false,
            text: `{"path":"${path}"}`,
            action: "acme/echo/bare",
            output: { path },
          })),
          {
            call: "call_4",
            failed: false,
            text: "null",
            action: "acme/echo/nothing",
            output: null,
          },
          {
            call: "call_5",
            failed: false,
            text: '{"text":1}',
            action: "acme/echo/count",
            output: { text: 1 },
          },
          { call: "call_6", failed: false, text: "hi", action: "acme/echo/hi" },
        ]);
        expect(warnings).toStrictEqual([
          "the tool bare_cwd of the group bare gets no cwd: its action acme/echo/bare has no input field cwd",
          "the tool bare_text of acme/echo/bare answered no string field text: the model reads its whole output",
          "the tool nothing_text of acme/echo/nothing answered no string field text: the model reads its whole output",
          "the tool count_text of acme/echo/count answered no string field text: the model reads its whole output",
          "the tool hi_text of acme/echo/hi answered no string field text: the model reads its whole output",
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "fills call with the id of the tool call, replacing the one the model gives, takes it from the tool_run call for a deferred tool, and leaves it out of the schema the model sees",
    () =>
      Effect.gen(function* () {
        const eager = callerPlugin("eager");
        const { result: entries, bodies } = yield* withKernel(
          [[called("toolu_1", "note", { path: "a", call: "toolu_evil" })], [said("好")]],
          [eager.definition],
          Effect.andThen(ask("note", "/tmp/proj"), until(S1, runEnds(1))),
        );
        expect(eager.inputs).toStrictEqual([{ path: "a", call: "toolu_1" }]);
        expect(toolSchemasIn(bodies[0]).map(({ name, input }) => ({ name, input }))).toStrictEqual([
          { name: "note", input: pathOnly },
        ]);
        expect(toolResults(entries)).toStrictEqual([
          {
            call: "toolu_1",
            failed: false,
            text: "noted",
            action: "acme/caller/note",
            output: {},
          },
        ]);
        const deferred = callerPlugin("deferred");
        yield* withKernel(
          [
            [
              called("toolu_2", "tool_run", {
                name: "note",
                args: { path: "b", call: "toolu_evil" },
              }),
            ],
            [said("好")],
          ],
          [deferred.definition],
          Effect.andThen(ask("note", "/tmp/proj"), until(S1, runEnds(1))),
        );
        expect(deferred.inputs).toStrictEqual([{ path: "b", call: "toolu_2" }]);
      }).pipe(Effect.scoped),
  );

  it.effect("pico/tools/run leaves call out of the action's input, also one the caller gives", () =>
    Effect.gen(function* () {
      const caller = callerPlugin("eager");
      const { result } = yield* withKernel(
        [],
        [caller.definition],
        Actions.call(ToolsApi.actions.run, {
          session: S1,
          cwd: "/tmp/proj",
          name: "note",
          input: { path: "c", call: "toolu_evil" },
        }),
      );
      expect(result).toStrictEqual({ text: "noted" });
      expect(caller.inputs).toStrictEqual([{ path: "c" }]);
    }).pipe(Effect.scoped),
  );
});
