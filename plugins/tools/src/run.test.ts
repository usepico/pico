import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import { Action, Actions, Decision, Hooks, KernelApi, Plugin } from "@usepico/kernel-api";
import { type ToolGroup, ToolsApi } from "@usepico/tools/api";
import { SessionId } from "@usepico/transcript/api";
import {
  EchoApi,
  echoPlugin,
  KitApi,
  kitPlugin,
  mailPlugin,
  S1,
  slowFor,
  TodoApi,
  todoPlugin,
  untilSleeping,
  withKernel,
} from "../test/tools.ts";

const S2 = SessionId.make("01KDVDNA00Y5ZJ9J6DJ1N2CK3M");
const cwd = "/tmp/w";

const echoGroup: ToolGroup = {
  group: "echo",
  description: "Echoes paths.",
  tools: [
    {
      tool: "echo",
      action: EchoApi.actions.echo.name,
      mode: "eager",
      context: ["cwd", "session"],
      outputField: "text",
    },
    { tool: "say", action: EchoApi.actions.hi.name, mode: "eager" },
    { tool: "say", action: EchoApi.actions.count.name, mode: "eager" },
    { tool: "where", action: EchoApi.actions.where.name, mode: "eager", context: ["cwd"] },
    { tool: "fail", action: EchoApi.actions.fail.name, mode: "deferred" },
  ],
};

// test/ui hides mail_send from S1, as a profile that denies it would.
const hideMailSendFromS1 = Hooks.on(
  ToolsApi.hooks.expose,
  (exposed) =>
    Effect.succeed(
      exposed.session !== S1
        ? exposed
        : {
            ...exposed,
            groups: exposed.groups.map((group) => ({
              ...group,
              tools: group.tools.filter(({ tool }) => tool !== "mail_send"),
            })),
          },
    ),
  { stage: "filter" },
);

const blockArchive = Hooks.on(
  KernelApi.hooks["action-call"],
  (value) =>
    Effect.succeed(
      value.call.action === TodoApi.actions.archive.name
        ? { call: value.call, decision: Decision.block("archiving is off") }
        : value,
    ),
  { stage: "extend" },
);

const run = (name: string, input: Schema.Json, session = S1) =>
  Actions.call(ToolsApi.actions.run, { session, cwd, name, input });

const failure = (name: string, input: Schema.Json, session = S1) =>
  Effect.match(run(name, input, session), {
    onFailure: ({ message }) => message,
    onSuccess: (output) => `succeeded: ${JSON.stringify(output)}`,
  });

const kernelWith = <A>(script: Parameters<typeof withKernel<A>>[2]) =>
  Effect.gen(function* () {
    const echo = echoPlugin([echoGroup]);
    const { result } = yield* withKernel(
      [],
      [echo.definition, mailPlugin(), todoPlugin().definition],
      script,
      { more: Effect.andThen(hideMailSendFromS1, blockArchive) },
    );
    return { result, inputs: echo.inputs };
  });

describe("pico/tools/run", () => {
  it.effect(
    "answers the output of an eager or a deferred tool's action as it is, outputField included, with the tool's context fields filled from session and cwd; fails on a name no tool has with the closest names, on a tool the expose hook hides from the session as on such a name, and on a renamed tool with its new names, naming no action; and fails when the action fails, with the tool, the code and the message, the action named as the tool: invalid input, a failure of the action, and a call the action-call hook blocks",
    () =>
      Effect.gen(function* () {
        const { result, inputs } = yield* kernelWith(
          Effect.all([
            run("echo", { path: "a.txt", cwd: "/elsewhere" }),
            run("mail_archive", { before: "2026-01-01" }),
            failure("mail_lst", {}),
            failure("mail_send", { to: "a@example.com", text: "hi" }),
            run("mail_send", { to: "a@example.com", text: "hi" }, S2),
            failure("say", {}),
            failure("todo_add", {}),
            failure("fail", {}),
            failure("todo_archive", {}),
            failure("where", 5),
          ]),
        );
        expect(result).toStrictEqual([
          { path: "a.txt", cwd, session: S1, text: "echoed a.txt" },
          "archived before 2026-01-01",
          "No tool mail_lst. Closest: mail_list, fail, todo_list",
          "No tool mail_send. Closest: mail_list, fail, mail_archive",
          "sent to a@example.com",
          "say was renamed: acme_echo_count, acme_echo_hi",
          'todo_add invalid: invalid input for todo_add: Missing key at ["title"]',
          "fail failed: the disk is full",
          "todo_archive denied: archiving is off",
          "where invalid: invalid input for where: Expected object",
        ]);
        expect(inputs).toStrictEqual([{ path: "a.txt", cwd, session: S1 }]);
      }).pipe(Effect.scoped),
  );

  it.effect("waits for a tool that runs past an action's default 5 seconds", () =>
    Effect.gen(function* () {
      const kit = yield* kitPlugin([
        {
          group: "kit",
          description: "Odd jobs.",
          tools: [{ tool: "kit_slow", action: KitApi.actions.slow.name, mode: "eager" }],
        },
      ]);
      const { result } = yield* withKernel(
        [],
        [kit.definition],
        Effect.gen(function* () {
          const running = yield* Effect.forkChild(run("kit_slow", {}));
          yield* untilSleeping(slowFor);
          yield* TestClock.adjust(slowFor);
          return yield* Fiber.join(running);
        }),
      );
      expect(result).toBe("done");
    }).pipe(Effect.scoped),
  );

  it.effect(
    "passes an own __proto__ key of the input to the action, of a tool with context fields and of one without",
    () =>
      Effect.gen(function* () {
        const ProbeApi = Plugin.api("acme/probe", {
          actions: {
            check: Action.command({
              description: "Answer its input as JSON text.",
              input: Schema.Struct({
                ["__proto__"]: Schema.Json,
                cwd: Schema.optionalKey(Schema.String),
              }),
              output: Schema.String,
            }),
          },
        });
        const probe = Plugin.define(ProbeApi, {
          setup: () =>
            Effect.as(
              Hooks.on(
                ToolsApi.hooks.expose,
                (exposed) =>
                  Effect.succeed({
                    ...exposed,
                    groups: [
                      ...exposed.groups,
                      {
                        group: "probe",
                        description: "Checks inputs.",
                        tools: [
                          {
                            tool: "check",
                            action: ProbeApi.actions.check.name,
                            mode: "eager",
                            context: ["cwd"],
                          },
                          { tool: "check_own", action: ProbeApi.actions.check.name, mode: "eager" },
                        ],
                      },
                    ],
                  }),
                { stage: "extend" },
              ),
              { check: { run: (input) => Effect.succeed(JSON.stringify(input)) } },
            ),
        });
        const input = (): Schema.Json => JSON.parse('{"__proto__":{"injected":true}}');
        const { result } = yield* withKernel(
          [],
          [probe],
          Effect.all([run("check", input()), run("check_own", input())]),
        );
        expect(result).toStrictEqual([
          '{"__proto__":{"injected":true},"cwd":"/tmp/w"}',
          '{"__proto__":{"injected":true}}',
        ]);
      }).pipe(Effect.scoped),
  );
});

describe("pico/tools/search", () => {
  it.effect(
    "answers every eager and deferred tool that matches, past tool_search's 5, the named one first, each as its name, description and input schema without context fields, and none the expose hook hides",
    () =>
      Effect.gen(function* () {
        const search = (query: string) =>
          Actions.call(ToolsApi.actions.search, { session: S1, cwd, query });
        const { result } = yield* kernelWith(
          Effect.all([search("acme"), search("echo"), search("printer")]),
        );
        const [all, echoed, none] = result;
        expect(all.map(({ name }) => name).toSorted()).toStrictEqual([
          "acme_echo_count",
          "acme_echo_hi",
          "echo",
          "fail",
          "mail_archive",
          "mail_list",
          "todo_add",
          "todo_archive",
          "todo_list",
          "where",
        ]);
        expect(echoed[0]).toStrictEqual({
          name: "echo",
          description: "Echo a path and where it was asked from.",
          input: {
            type: "object",
            properties: { path: { type: "string" } },
            required: ["path"],
            additionalProperties: false,
          },
        });
        expect(none).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );
});
