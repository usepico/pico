import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import { Action, Decision, Hooks, Plugin } from "@pico/plugin-api";
import { conversation, firstRun, s1, tools } from "../test/conversation.ts";
import { Echo, echo, handlers } from "../test/plugins.ts";
import { call, linesOf, reply, text } from "../test/scripted.ts";

const Profile = Plugin.api("test/profile", {});
const withoutEcho = Plugin.define(Profile, {
  setup: () =>
    Hooks.context({
      init: (context) =>
        Effect.succeed({
          ...context,
          actions: context.actions.filter(({ name }) => name !== Echo.actions.echo.name),
        }),
      entry: (context) => Effect.succeed(context),
    }),
});

describe("a call in a Reply", () => {
  it.effect("runs with by and root Model, naming the reply and its seen, and the session", () =>
    Effect.gen(function* () {
      const { layer } = yield* conversation([
        reply(call("c1", "tools_whoami", {})),
        reply(text("Done.")),
      ]);
      const entries = yield* firstRun.pipe(Effect.provide(layer));
      const [, runStart, asking, answered] = entries;
      const by = { _tag: "Model", reply: asking?.seq, seen: runStart?.seq };
      expect(answered?.data).toStrictEqual({
        _tag: "Direct",
        call: "c1",
        outcome: { _tag: "Success", output: { id: "c1", session: s1, by, root: by } },
      });
    }),
  );

  it.effect(
    "gets invalid when it names an unknown action or one this model call was not offered",
    () =>
      Effect.gen(function* () {
        const { provider, layer } = yield* conversation(
          [
            reply(
              call("c1", "notes_remove", {}),
              call("c2", "tools_peek", {}),
              call("c3", "echo_echo", { text: "Hi" }),
              call("c4", "tools_whoami", {}),
            ),
            reply(text("Done.")),
          ],
          [tools, echo, withoutEcho],
        );
        const entries = yield* firstRun.pipe(Effect.provide(layer));
        expect(linesOf(entries).slice(3, 6)).toStrictEqual([
          "result c1 invalid: unknown action notes_remove",
          "result c2 invalid: tools_peek was not offered to the model",
          "result c3 invalid: echo_echo was not offered to the model",
        ]);
        expect(linesOf(entries)[6]).toMatch(/^result c4 \{"id":"c4"/u);
        expect(provider.received[0]?.actions.map(({ name }) => name)).toStrictEqual([
          "tools_gauge",
          "tools_whoami",
        ]);
      }),
  );

  it.effect("whose handler interrupts itself gets an interrupted result, and the run goes on", () =>
    Effect.gen(function* () {
      const Queue = Plugin.api("test/queue", {
        actions: {
          stop: Action.command({
            description: "Stop the print queue.",
            expose: "eager",
            input: Schema.Struct({}),
            output: Schema.Struct({}),
          }),
        },
      });
      const queue = Plugin.define(Queue, {
        setup: () => Effect.succeed({ stop: { run: () => Effect.interrupt } }),
      });
      const { layer } = yield* conversation(
        [reply(call("c1", "queue_stop", {})), reply(text("The queue stopped."))],
        [queue],
      );
      expect(linesOf(yield* firstRun.pipe(Effect.provide(layer)))).toStrictEqual([
        "input Is the printer back?",
        "run-start",
        "Reply c1:queue_stop",
        "result c1 interrupted: queue_stop was interrupted",
        "Reply The queue stopped.",
        "run-end Done",
      ]);
    }),
  );
});

describe("a call in a Reply, under action.call handlers", () => {
  it.effect("is decided by them, and they see root Model", () =>
    Effect.gen(function* () {
      const Guard = Plugin.api("test/guard", {});
      const guard = Plugin.define(Guard, {
        setup: () =>
          Hooks.actionCall.on({ _tag: "Eq", target: "/root/_tag", is: "Model" }, () =>
            Effect.succeed(Decision.block("models may not ask who they are")),
          ),
      });
      const { layer } = yield* conversation(
        [reply(call("c1", "tools_whoami", {})), reply(text("Done."))],
        [tools, guard],
      );
      const entries = yield* firstRun.pipe(Effect.provide(layer));
      expect(linesOf(entries)[3]).toBe("result c1 denied: models may not ask who they are");
    }),
  );

  it.effect("is not run when one of them interrupts itself, and gets an interrupted result", () =>
    Effect.gen(function* () {
      const purges = yield* Ref.make(0);
      const Queue = Plugin.api("test/queue", {
        actions: {
          purge: Action.command({
            description: "Purge the print queue.",
            expose: "eager",
            input: Schema.Struct({}),
            output: Schema.Struct({}),
          }),
        },
      });
      const queue = Plugin.define(Queue, {
        setup: () =>
          Effect.succeed({
            purge: {
              run: () =>
                Effect.as(
                  Ref.update(purges, (n) => n + 1),
                  {},
                ),
            },
          }),
      });
      const guard = handlers(Plugin.api("test/guard", {}), [{ handler: () => Effect.interrupt }]);
      const { layer } = yield* conversation(
        [reply(call("c1", "queue_purge", {})), reply(text("The queue stays."))],
        [queue, guard],
      );
      expect(linesOf(yield* firstRun.pipe(Effect.provide(layer)))).toStrictEqual([
        "input Is the printer back?",
        "run-start",
        "Reply c1:queue_purge",
        "result c1 interrupted: queue_purge was interrupted",
        "Reply The queue stays.",
        "run-end Done",
      ]);
      expect(yield* Ref.get(purges)).toBe(0);
    }),
  );
});
