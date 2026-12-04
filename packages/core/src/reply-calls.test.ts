import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import { Action, Decision, Hooks, Plugin } from "@pico/plugin-api";
import { conversation, errors, firstRun, s1, tools } from "../test/conversation.ts";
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
  it.effect(
    "of an action that takes no input gets invalid for anything but {}, and its handler runs only for {}",
    () =>
      Effect.gen(function* () {
        const resets = yield* Ref.make(0);
        const Panel = Plugin.api("test/panel", {
          actions: {
            reset: Action.command({
              description: "Reset the printer's control panel.",
              expose: "eager",
              output: Schema.Struct({}),
            }),
          },
        });
        const panel = Plugin.define(Panel, {
          setup: () =>
            Effect.succeed({
              reset: {
                run: () =>
                  Effect.as(
                    Ref.update(resets, (count) => count + 1),
                    {},
                  ),
              },
            }),
        });
        const { provider, layer } = yield* conversation(
          [
            reply(
              call("c1", "panel_reset", { verbose: true }),
              call("c2", "panel_reset", { verbose: true, force: false }),
              call("c3", "panel_reset", "str"),
              call("c4", "panel_reset", 42),
              call("c5", "panel_reset", []),
              call("c6", "panel_reset", {}),
            ),
            reply(text("Done.")),
          ],
          [panel],
        );
        const entries = yield* firstRun.pipe(Effect.provide(layer));
        const rejects = "invalid: panel_reset rejects its input:";
        expect(linesOf(entries).slice(3, 9)).toStrictEqual([
          `result c1 ${rejects} it takes no fields, and it got verbose`,
          `result c2 ${rejects} it takes no fields, and it got verbose, force`,
          `result c3 ${rejects} it takes {}, and it got "str"`,
          `result c4 ${rejects} it takes {}, and it got 42`,
          `result c5 ${rejects} it takes {}, and it got []`,
          "result c6 {}",
        ]);
        expect(yield* Ref.get(resets)).toBe(1);
        expect(provider.received[0]?.actions).toStrictEqual([
          {
            name: "panel_reset",
            description: "Reset the printer's control panel.",
            input: { type: "object", additionalProperties: false },
            expose: "eager",
          },
        ]);
      }),
  );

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

  it.effect(
    "naming an unknown action gets up to three offered names closest to it, ignoring separators and a plugin prefix, and none when it is longer than 128 characters",
    () =>
      Effect.gen(function* () {
        const action = Action.query({
          description: "Read a print queue.",
          expose: "eager",
          output: Schema.Struct({}),
        });
        const Queues = Plugin.api("test/queue", {
          actions: { a: action, b: action, c: action, x: action },
        });
        const read = { run: () => Effect.succeed({}) };
        const queues = Plugin.define(Queues, {
          setup: () => Effect.succeed({ a: read, b: read, c: read, x: read }),
        });
        const within = `${"x".repeat(116)}/tools_gauge`;
        const beyond = `${"x".repeat(117)}/tools_gauge`;
        const { layer } = yield* conversation(
          [
            reply(
              call("c1", "tools/gauge", {}),
              call("c2", "pico/tools_whoami", {}),
              call("c3", "gauge", {}),
              call("c4", "tools-who", {}),
              call("c5", "queue/x", {}),
              call("c6", "printer_status", {}),
              call("c7", within, {}),
              call("c8", beyond, {}),
            ),
            reply(text("Done.")),
          ],
          [tools, echo, queues],
        );
        const entries = yield* firstRun.pipe(Effect.provide(layer));
        expect(linesOf(entries).slice(3, 11)).toStrictEqual([
          "result c1 invalid: unknown action tools/gauge; closest offered: tools_gauge",
          "result c2 invalid: unknown action pico/tools_whoami; closest offered: tools_whoami",
          "result c3 invalid: unknown action gauge; closest offered: tools_gauge",
          "result c4 invalid: unknown action tools-who; closest offered: tools_whoami",
          "result c5 invalid: unknown action queue/x; closest offered: queue_x, queue_a, queue_b",
          "result c6 invalid: unknown action printer_status",
          `result c7 invalid: unknown action ${within}; closest offered: tools_gauge, queue_a, tools_whoami`,
          `result c8 invalid: unknown action ${beyond}`,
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

  it.effect("whose output is not JSON gets failed, logged, and the next call runs", () =>
    errors((logs) =>
      Effect.gen(function* () {
        const { layer } = yield* conversation([
          reply(call("c1", "tools_gauge", {}), call("c2", "tools_whoami", {})),
          reply(text("The gauge reads nothing.")),
        ]);
        const lines = linesOf(yield* firstRun.pipe(Effect.provide(layer)));
        expect(lines.slice(0, 4)).toStrictEqual([
          "input Is the printer back?",
          "run-start",
          "Reply c1:tools_gauge c2:tools_whoami",
          "result c1 failed: tools_gauge returned output that is not JSON",
        ]);
        expect(lines[4]).toMatch(/^result c2 \{"id":"c2"/u);
        expect(lines.slice(5)).toStrictEqual(["Reply The gauge reads nothing.", "run-end Done"]);
        expect(logs).toStrictEqual(["tools_gauge failed"]);
      }),
    ),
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
