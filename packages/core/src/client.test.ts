import { describe, expect, it } from "@effect/vitest";
import { Database } from "bun:sqlite";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import * as Core from "@pico/core";
import { Action, Actions, Decision, type Outcome, Plugin, type Rule } from "@pico/plugin-api";
import { firstRun, s1, tools } from "../test/conversation.ts";
import { tempFile } from "../test/fixtures.ts";
import { Echo, echo, handlers, plugin, recording, Seen, seen, settled } from "../test/plugins.ts";
import { probe } from "../test/probe.ts";
import { script } from "../test/script.ts";
import { models, reply, scripted, text } from "../test/scripted.ts";
import { errorWithMessage, noPrototype, revokedProxy } from "../test/unprintable.ts";

const client = { _tag: "Client" } as const;

const Relay = Plugin.api("test/relay", {
  actions: {
    seen: Action.command({
      description: "Call test/seen and return what its handler saw.",
      output: Schema.Json,
    }),
    echo: Action.command({
      description: "Call echo_echo and say how it went.",
      output: Schema.String,
    }),
  },
});

const relay = Plugin.define(Relay, {
  requires: [Seen, Echo],
  setup: () =>
    Effect.succeed({
      seen: { run: () => Actions.call(Seen.actions.seen, {}) },
      echo: { run: () => settled(Actions.call(Echo.actions.echo, { text: "Hi" })) },
    }),
});

const Work = Plugin.api("test/work", {
  actions: {
    print: Action.command({
      description: "Print for `seconds`, within 2 seconds unless the caller says otherwise.",
      timeout: Duration.seconds(2),
      input: Schema.Struct({ seconds: Schema.Int }),
      output: Schema.Struct({}),
    }),
    crash: Action.command({ description: "Die.", output: Schema.Struct({}) }),
    wait: Action.command({
      description: "Wait until the test opens the gate.",
      output: Schema.Struct({}),
    }),
  },
});

interface Gate {
  readonly entered: Deferred.Deferred<void>;
  readonly open: Deferred.Deferred<void>;
  readonly interrupted: Deferred.Deferred<void>;
}

const gate = Effect.all({
  entered: Deferred.make<void>(),
  open: Deferred.make<void>(),
  interrupted: Deferred.make<void>(),
});

const work = ({ entered, open, interrupted }: Gate) =>
  Plugin.define(Work, {
    setup: () =>
      Effect.succeed({
        print: { run: ({ seconds }) => Effect.as(Effect.sleep(Duration.seconds(seconds)), {}) },
        crash: { run: () => Effect.die(new Error("the spool file is corrupt")) },
        wait: {
          run: () =>
            Deferred.succeed(entered, undefined).pipe(
              Effect.andThen(Deferred.await(open)),
              Effect.onInterrupt(() => Deferred.succeed(interrupted, undefined)),
              Effect.as({}),
            ),
        },
      }),
  });

const withWork = <A, E, R>(body: (opened: Gate) => Effect.Effect<A, E, R>) =>
  Effect.flatMap(gate, (opened) =>
    Effect.provide(body(opened), probe({ plugins: [work(opened)] })),
  );

const guard = (id: string, rule: Rule, message: string) =>
  handlers(Plugin.api(id, {}), [{ rule, handler: () => Effect.succeed(Decision.block(message)) }]);

const clientOnly = (action: string, caller: "/by/_tag" | "/root/_tag"): Rule => ({
  _tag: "And",
  rules: [
    { _tag: "Eq", target: "/action", is: action },
    { _tag: "Eq", target: caller, is: "Client" },
  ],
});

const rowsOf = (file: string) => {
  const db = new Database(file, { readonly: true });
  try {
    return {
      sessions: db.query("SELECT id FROM sessions ORDER BY id").all(),
      entries: db.query("SELECT seq, session_id AS session, kind FROM entries ORDER BY seq").all(),
    };
  } finally {
    db.close();
  }
};

const failed = (
  code: Extract<Outcome, { readonly _tag: "Failure" }>["code"],
  message: string,
): Outcome => ({ _tag: "Failure", code, message });

describe("Core.Client", () => {
  it.effect(
    "calls an action by name with by and root Client and no parent, also one never offered to the model",
    () =>
      Effect.gen(function* () {
        const { call } = yield* Core.Client;
        expect(yield* call("tools_peek", {})).toStrictEqual({ _tag: "Success", output: {} });
        expect(yield* call("seen_seen", {})).toStrictEqual({
          _tag: "Success",
          output: { id: "client-2", by: client, root: client },
        });
        expect(yield* call("relay_seen", {})).toStrictEqual({
          _tag: "Success",
          output: { id: "client-3/1", by: plugin("test/relay"), root: client, parent: "client-3" },
        });
      }).pipe(Effect.provide(probe({ plugins: [tools, seen, echo, relay] }))),
  );

  it.effect(
    "lets an action.call rule on /by/_tag or /root/_tag block a client's call and the calls inside it, but not a plugin's",
    () =>
      Effect.gen(function* () {
        const { call } = yield* Core.Client;
        expect(yield* call("echo_echo", { text: "Hi" })).toStrictEqual(
          failed("denied", "Clients may not echo."),
        );
        expect(yield* call("relay_echo", {})).toStrictEqual({
          _tag: "Success",
          output: "Denied: Clients may not echo.",
        });
        expect(yield* call("tools_peek", {})).toStrictEqual(
          failed("denied", "Only plugins may peek."),
        );
        expect(yield* Actions.call(Echo.actions.echo, { text: "Hi" })).toStrictEqual({
          text: "Hi",
        });
        expect(yield* Actions.call(Relay.actions.echo, {})).toBe("succeeded");
      }).pipe(
        Effect.provide(
          probe({
            plugins: [
              tools,
              seen,
              echo,
              relay,
              guard("test/root", clientOnly("echo_echo", "/root/_tag"), "Clients may not echo."),
              guard("test/by", clientOnly("tools_peek", "/by/_tag"), "Only plugins may peek."),
            ],
            requires: [Echo, Relay],
          }),
        ),
      ),
  );

  it.effect("runs the action.call handlers in the order Core.HookOrders lists", () =>
    Effect.gen(function* () {
      const log = yield* Ref.make<ReadonlyArray<string>>([]);
      const hooked = [
        handlers(Plugin.api("test/a", {}), [
          { handler: recording(log, "a"), options: { after: "*" } },
        ]),
        handlers(Plugin.api("test/b", {}), [{ handler: recording(log, "b") }]),
      ];
      const orders = yield* Effect.gen(function* () {
        yield* (yield* Core.Client).call("echo_echo", { text: "Hi" });
        return yield* Core.HookOrders;
      }).pipe(Effect.provide(probe({ plugins: [echo, ...hooked] })));
      expect(orders.actionCall.map((handler) => handler.plugin)).toStrictEqual([
        "test/b",
        "test/a",
      ]);
      expect(yield* Ref.get(log)).toStrictEqual(["b", "a"]);
    }),
  );

  it.effect(
    "gives invalid for a name no plugin registered, with the closest registered names, never-offered ones included",
    () =>
      Effect.gen(function* () {
        const { call } = yield* Core.Client;
        expect(yield* call("tool_peek", {})).toStrictEqual(
          failed("invalid", "unknown action tool_peek; closest: tools_peek"),
        );
        expect(yield* call("tools peek", {})).toStrictEqual(
          failed("invalid", "unknown action tools peek; closest: tools_peek"),
        );
        expect(yield* call("fax_send", {})).toStrictEqual(
          failed("invalid", "unknown action fax_send"),
        );
        expect(yield* call("", {})).toStrictEqual(failed("invalid", "unknown action "));
      }).pipe(Effect.provide(probe({ plugins: [tools, echo] }))),
  );

  it.effect(
    "needs a session for an action that declares one, and passes on the session it gets",
    () =>
      Effect.gen(function* () {
        const { call } = yield* Core.Client;
        expect(yield* call("tools_whoami", {})).toStrictEqual(
          failed("invalid", "tools_whoami needs a session"),
        );
        expect(yield* call("tools_whoami", {}, { session: s1 })).toStrictEqual({
          _tag: "Success",
          output: { id: "client-2", session: s1, by: client, root: client },
        });
      }).pipe(Effect.provide(probe({ plugins: [tools] }))),
  );

  it.effect(
    "decodes the input with the action's schema: extra fields, and any input to an action that takes none, are invalid",
    () =>
      Effect.gen(function* () {
        const { call } = yield* Core.Client;
        expect(yield* call("echo_echo", { text: "Hi", loud: true })).toStrictEqual(
          failed(
            "invalid",
            'echo_echo rejects its input: Expected no excess property\n  at ["loud"]',
          ),
        );
        expect(yield* call("tools_peek", { verbose: true })).toStrictEqual(
          failed("invalid", "tools_peek rejects its input: it takes no fields, and it got verbose"),
        );
        expect(yield* call("echo_echo", { text: "Hi" })).toStrictEqual({
          _tag: "Success",
          output: { text: "Hi" },
        });
      }).pipe(Effect.provide(probe({ plugins: [tools, echo] }))),
  );

  it.effect("ends a call at the client's timeout before the action's own", () =>
    withWork(() =>
      Effect.gen(function* () {
        const { call } = yield* Core.Client;
        const longer = yield* Effect.forkChild(
          call("work_print", { seconds: 5 }, { timeout: Duration.seconds(10) }),
        );
        const own = yield* Effect.forkChild(call("work_print", { seconds: 5 }));
        const shorter = yield* Effect.forkChild(
          call("work_print", { seconds: 5 }, { timeout: Duration.seconds(1) }),
        );
        yield* TestClock.adjust(Duration.seconds(5));
        expect(yield* Fiber.join(shorter)).toStrictEqual(
          failed("timeout", "work_print ran longer than 1s; it may or may not have taken effect"),
        );
        expect(yield* Fiber.join(own)).toStrictEqual(
          failed("timeout", "work_print ran longer than 2s; it may or may not have taken effect"),
        );
        expect(yield* Fiber.join(longer)).toStrictEqual({ _tag: "Success", output: {} });
      }),
    ),
  );

  it.effect("turns a handler's defect into failed and logs it", () => {
    const errors: Array<unknown> = [];
    const collector = Logger.make<unknown, void>(({ logLevel, message }) => {
      if (logLevel === "Error") errors.push(Array.isArray(message) ? message[0] : message);
    });
    return withWork(() =>
      Effect.gen(function* () {
        const { call } = yield* Core.Client;
        expect(yield* call("work_crash", {})).toStrictEqual(
          failed("failed", "the spool file is corrupt"),
        );
        expect(errors).toStrictEqual(["work_crash failed"]);
      }),
    ).pipe(Effect.provide(Logger.layer([collector])));
  });

  const unprintable = "a defect that cannot be printed";

  it.effect.each([
    {
      kind: "an object with no prototype",
      defect: noPrototype({ reason: "the toner ran out" }),
      says: '{"reason":"the toner ran out"}',
    },
    {
      kind: "an Error whose message getter throws",
      defect: errorWithMessage(() => {
        throw new Error("the message is on a disk that is gone");
      }),
      says: unprintable,
    },
    {
      kind: "an Error whose message is a number",
      defect: errorWithMessage(() => 42),
      says: unprintable,
    },
    {
      kind: "an Error whose message is a revoked Proxy",
      defect: errorWithMessage(revokedProxy),
      says: unprintable,
    },
  ])("turns a handler's defect into failed with a text message, for $kind", ({ defect, says }) => {
    const logs: Array<string> = [];
    const printed = Logger.map(Logger.formatSimple, (line) => {
      logs.push(line);
    });
    return Effect.gen(function* () {
      const Wreck = Plugin.api("test/wreck", {
        actions: { wreck: Action.command({ description: "Die.", output: Schema.Struct({}) }) },
      });
      const wreck = Plugin.define(Wreck, {
        setup: () => Effect.succeed({ wreck: { run: () => Effect.die(defect) } }),
      });
      const outcome = yield* Effect.scoped(
        Effect.flatMap(Layer.build(probe({ plugins: [wreck] })), (core) =>
          Context.get(core, Core.Client).call("wreck_wreck", {}),
        ),
      );
      expect(outcome).toStrictEqual(failed("failed", says));
      expect(logs).toHaveLength(1);
      expect(logs[0]).toContain("wreck_wreck failed");
    }).pipe(Effect.provide(Logger.layer([printed])));
  });

  it.effect(
    "runs a delegating action, whose every Delegate.call gets invalid, and writes nothing to pico.db",
    () =>
      Effect.gen(function* () {
        const database = yield* tempFile;
        const provider = yield* scripted();
        yield* provider.answer(reply(text("Done.")));
        const before = yield* Effect.gen(function* () {
          const before = yield* firstRun;
          const { call } = yield* Core.Client;
          expect(
            yield* call(
              "script_run",
              { steps: [{ action: "echo_echo", input: { text: "Hi" } }] },
              { session: s1 },
            ),
          ).toStrictEqual({
            _tag: "Success",
            output: [
              {
                outcome: failed("invalid", "Delegate needs a call the model made"),
                text: "invalid: Delegate needs a call the model made",
              },
            ],
          });
          expect(yield* call("tools_whoami", {}, { session: s1 })).toStrictEqual({
            _tag: "Success",
            output: { id: "client-2", session: s1, by: client, root: client },
          });
          expect(yield* call("tools_whoami", { extra: 1 }, { session: s1 })).toStrictEqual(
            failed(
              "invalid",
              "tools_whoami rejects its input: it takes no fields, and it got extra",
            ),
          );
          return before;
        }).pipe(
          Effect.provide(
            probe({ database, plugins: [provider.plugin, models(), tools, echo, script()] }),
          ),
        );
        expect(rowsOf(database)).toStrictEqual({
          sessions: [{ id: s1 }],
          entries: before.map(({ seq, session, kind }) => ({ seq, session, kind })),
        });
      }),
  );

  it.effect("is a call of its own, which the call it was started in does not end", () =>
    Effect.gen(function* () {
      const handed = yield* Deferred.make<Core.Client["Service"]>();
      const answered = yield* Deferred.make<Outcome>();
      const Door = Plugin.api("test/door", {
        actions: {
          open: Action.command({
            description: "Start a client call of work_wait and return once it waits.",
            output: Schema.Struct({}),
          }),
        },
      });
      const door = (opened: Gate) =>
        Plugin.define(Door, {
          setup: () =>
            Effect.succeed({
              open: {
                run: () =>
                  Effect.forkDetach(
                    Deferred.await(handed).pipe(
                      Effect.flatMap(({ call }) => call("work_wait", {})),
                      Effect.flatMap((outcome) => Deferred.succeed(answered, outcome)),
                    ),
                    { startImmediately: true },
                  ).pipe(Effect.andThen(Deferred.await(opened.entered)), Effect.as({})),
              },
            }),
        });
      yield* Effect.flatMap(gate, (opened) =>
        Effect.gen(function* () {
          yield* Deferred.succeed(handed, yield* Core.Client);
          yield* Actions.call(Door.actions.open, {});
          yield* Deferred.succeed(opened.open, undefined);
          expect(yield* Deferred.await(answered)).toStrictEqual({ _tag: "Success", output: {} });
        }).pipe(Effect.provide(probe({ plugins: [work(opened), door(opened)], requires: [Door] }))),
      );
    }),
  );

  it.effect("stops the handler when the client's fiber is interrupted, with no outcome", () =>
    withWork((opened) =>
      Effect.gen(function* () {
        const { call } = yield* Core.Client;
        const fiber = yield* Effect.forkChild(call("work_wait", {}));
        yield* Deferred.await(opened.entered);
        yield* Fiber.interrupt(fiber);
        expect(Exit.hasInterrupts(yield* Fiber.await(fiber))).toBe(true);
        expect(yield* Deferred.isDone(opened.interrupted)).toBe(true);
      }),
    ),
  );
});
