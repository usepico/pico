import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import type * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import { Actions, Decision, Hooks, KernelApi } from "@usepico/kernel-api";
import { type ToolGroup, ToolsApi } from "@usepico/tools/api";
import { SessionId } from "@usepico/transcript/api";
import {
  dataDir,
  EchoApi,
  echoPlugin,
  KitApi,
  kitPlugin,
  mailPlugin,
  S1,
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
      text: "text",
    },
    { tool: "say", action: EchoApi.actions.hi.name, mode: "eager" },
    { tool: "say", action: EchoApi.actions.count.name, mode: "eager" },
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

const kernelWith = <A>(script: Parameters<typeof withKernel<A>>[3]) =>
  Effect.gen(function* () {
    const echo = echoPlugin([echoGroup]);
    const { result } = yield* withKernel(
      yield* dataDir,
      [],
      [echo.definition, mailPlugin(), todoPlugin().definition],
      script,
      Effect.andThen(hideMailSendFromS1, blockArchive),
    );
    return { result, inputs: echo.inputs };
  });

describe("pico/tools/run", () => {
  it.effect(
    "answers the output of an eager or a deferred tool's action as it is, text field included, with the tool's context fields filled from session and cwd",
    () =>
      Effect.gen(function* () {
        const { result, inputs } = yield* kernelWith(
          Effect.all([
            run("echo", { path: "a.txt", cwd: "/elsewhere" }),
            run("mail_archive", { before: "2026-01-01" }),
          ]),
        );
        expect(result).toStrictEqual([
          { path: "a.txt", cwd, session: S1, text: "echoed a.txt" },
          "archived before 2026-01-01",
        ]);
        expect(inputs).toStrictEqual([{ path: "a.txt", cwd, session: S1 }]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "fails on a name no tool has with the closest names, on a tool the expose hook hides from the session as on such a name, and on a renamed tool with its new names, naming no action",
    () =>
      Effect.gen(function* () {
        const { result } = yield* kernelWith(
          Effect.all([
            failure("mail_lst", {}),
            failure("mail_send", { to: "a@example.com", text: "hi" }),
            run("mail_send", { to: "a@example.com", text: "hi" }, S2),
            failure("say", {}),
          ]),
        );
        expect(result).toStrictEqual([
          "No tool mail_lst. Closest: mail_list, fail, todo_list",
          "No tool mail_send. Closest: mail_list, fail, mail_archive",
          "sent to a@example.com",
          "say was renamed: acme_echo_count, acme_echo_hi",
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "fails when the action fails, with the tool, the code and the message, the action named as the tool: invalid input, a failure of the action, and a call the action-call hook blocks",
    () =>
      Effect.gen(function* () {
        const { result } = yield* kernelWith(
          Effect.all([failure("todo_add", {}), failure("fail", {}), failure("todo_archive", {})]),
        );
        expect(result).toStrictEqual([
          'todo_add invalid: invalid input for todo_add: Missing key at ["title"]',
          "fail failed: the disk is full",
          "todo_archive denied: archiving is off",
        ]);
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
        yield* dataDir,
        [],
        [kit.definition],
        Effect.gen(function* () {
          const running = yield* Effect.forkChild(run("kit_slow", {}));
          yield* untilSleeping(20_000);
          yield* TestClock.adjust(20_000);
          return yield* Fiber.join(running);
        }),
      );
      expect(result).toBe("done");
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
