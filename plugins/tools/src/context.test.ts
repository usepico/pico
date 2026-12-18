import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import type { ToolGroup } from "@usepico/tools/api";
import { called, resultsIn, said, toolSchemasIn } from "@usepico/models/testing";
import {
  ask,
  dataDir,
  EchoApi,
  echoPlugin,
  runEnds,
  S1,
  toolResults,
  until,
  warningsInto,
  withKernel,
} from "../test/tools.ts";

const echoGroup = (mode: "eager" | "deferred"): ToolGroup => ({
  group: "echo",
  description: "Echoes paths.",
  tools: [
    {
      tool: "echo",
      action: EchoApi.actions.echo.name,
      mode,
      context: ["cwd", "session"],
      text: "text",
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

describe("a tool with context and text", () => {
  it.effect(
    "fills cwd and session into the action's input, shows the model a schema without them, and stores the action and its output without the text field",
    () =>
      Effect.gen(function* () {
        const echo = echoPlugin([echoGroup("eager")]);
        const { result: entries, bodies } = yield* withKernel(
          yield* dataDir,
          [[called("call_1", "echo", { path: "a" })], [said("好")]],
          [echo.definition],
          Effect.andThen(ask("echo a", "/tmp/proj"), until(S1, runEnds(1))),
        );
        expect(echo.inputs).toStrictEqual([{ path: "a", cwd: "/tmp/proj", session: S1 }]);
        expect(toolSchemasIn(bodies[0]).map(({ name, input }) => ({ name, input }))).toStrictEqual([
          { name: "echo", input: pathOnly },
        ]);
        expect(toolResults(entries)).toStrictEqual([
          {
            call: "call_1",
            failed: false,
            text: "echoed a",
            action: "acme/echo/echo",
            output: { path: "a", cwd: "/tmp/proj", session: S1 },
          },
        ]);
        expect(resultsIn(bodies[1])).toStrictEqual([
          { call: "call_1", failed: false, text: "echoed a" },
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "fills nothing into a tool on the same action that declares no context, and shows the model its cwd and session",
    () =>
      Effect.gen(function* () {
        const echo = echoPlugin([
          {
            group: "echo",
            description: "Echoes paths.",
            tools: [
              {
                tool: "echo",
                action: EchoApi.actions.echo.name,
                mode: "eager",
                context: ["cwd", "session"],
              },
              { tool: "echo_own", action: EchoApi.actions.echo.name, mode: "eager" },
            ],
          },
        ]);
        const { bodies } = yield* withKernel(
          yield* dataDir,
          [
            [
              called("call_1", "echo", { path: "a" }),
              called("call_2", "echo_own", { path: "b" }),
              called("call_3", "echo_own", { path: "c", cwd: "/mine" }),
            ],
            [said("好")],
          ],
          [echo.definition],
          Effect.andThen(ask("echo", "/tmp/proj"), until(S1, runEnds(1))),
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
      }).pipe(Effect.scoped),
  );

  it.effect(
    "as a deferred tool, tool_search shows its schema without cwd and session, and tool_run replaces the cwd and session the model gives and stores the action it ran",
    () =>
      Effect.gen(function* () {
        const echo = echoPlugin([echoGroup("deferred")]);
        const { result: entries } = yield* withKernel(
          yield* dataDir,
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
    "ignores a context field the action's input lacks, and a text field that its output lacks or holds as a non-string, or a string output, with a warning each, logged once",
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
              { tool: "bare_text", action: EchoApi.actions.bare.name, mode: "eager", text: "text" },
              {
                tool: "nothing_text",
                action: EchoApi.actions.nothing.name,
                mode: "eager",
                text: "text",
              },
              {
                tool: "count_text",
                action: EchoApi.actions.count.name,
                mode: "eager",
                text: "text",
              },
              { tool: "hi_text", action: EchoApi.actions.hi.name, mode: "eager", text: "text" },
            ],
          },
        ]);
        const { result: entries } = yield* withKernel(
          yield* dataDir,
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

  it.effect("answers an action's failure with the action it ran and no output", () =>
    Effect.gen(function* () {
      const echo = echoPlugin([
        {
          group: "echo",
          description: "Echoes paths.",
          tools: [{ tool: "echo_fail", action: EchoApi.actions.fail.name, mode: "eager" }],
        },
      ]);
      const { result: entries } = yield* withKernel(
        yield* dataDir,
        [[called("call_1", "echo_fail", {})], [said("好")]],
        [echo.definition],
        Effect.andThen(ask("fail"), until(S1, runEnds(1))),
      );
      expect(toolResults(entries)).toStrictEqual([
        {
          call: "call_1",
          failed: true,
          text: "echo_fail (acme/echo/fail) failed: the disk is full",
          action: "acme/echo/fail",
        },
      ]);
    }).pipe(Effect.scoped),
  );
});
