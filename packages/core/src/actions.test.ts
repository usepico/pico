import { describe, expect, it } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as SchemaGetter from "effect/SchemaGetter";
import * as TestClock from "effect/testing/TestClock";
import * as Core from "@pico/core";
import {
  Action,
  type ActionFailed,
  Actions,
  Decision,
  Hooks,
  InputId,
  Invalid,
  Plugin,
  Sessions,
  Transcript,
} from "@pico/plugin-api";
import { sessionId, ulid } from "../test/fixtures.ts";
import { Echo, echo, plugin, Seen, seen, settled, viewOf } from "../test/plugins.ts";
import { probe } from "../test/probe.ts";

const probeId = plugin("test/probe");

const Relay = Plugin.api("test/relay", {
  actions: {
    relay: Action.command({
      description: "Call test/seen and return both calls.",
      output: Schema.Struct({ outer: Schema.Json, inner: Schema.Json }),
    }),
    later: Action.command({
      description: "Start background work that calls test/seen after this call returns.",
      output: Schema.Struct({}),
    }),
  },
});

const relay = (later: Effect.Effect<void, never, Actions>) =>
  Plugin.define(Relay, {
    requires: [Seen],
    setup: () =>
      Effect.succeed({
        relay: {
          run: (_input, call) =>
            Effect.map(Actions.call(Seen.actions.seen, {}), (inner) => ({
              outer: viewOf(call),
              inner,
            })),
        },
        later: { run: () => Effect.as(Effect.forkDetach(later), {}) },
      }),
  });

describe("Actions.call", () => {
  it.effect("returns the output of the action it calls, typed by the action's schema", () =>
    Effect.gen(function* () {
      expect(
        yield* Actions.call(Echo.actions.echo, { text: "Is the printer back?" }),
      ).toStrictEqual({ text: "Is the printer back?" });
    }).pipe(Effect.provide(probe({ plugins: [echo], requires: [Echo] }))),
  );

  it.effect(
    "gives each handler its call: by is the calling plugin, root the outermost caller, parent the enclosing call",
    () =>
      Effect.gen(function* () {
        expect(yield* Actions.call(Relay.actions.relay, {})).toStrictEqual({
          outer: { id: "p1", by: probeId, root: probeId },
          inner: { id: "p1/1", by: plugin("test/relay"), root: probeId, parent: "p1" },
        });
        expect(yield* Actions.call(Seen.actions.seen, {})).toStrictEqual({
          id: "p2",
          by: probeId,
          root: probeId,
        });
      }).pipe(
        Effect.provide(probe({ plugins: [seen, relay(Effect.void)], requires: [Relay, Seen] })),
      ),
  );

  it.effect(
    "gives a call from background work that outlived its parent no parent, and the plugin that started it as root",
    () =>
      Effect.gen(function* () {
        const go = yield* Deferred.make<void>();
        const result = yield* Deferred.make<unknown>();
        const background = Deferred.await(go).pipe(
          Effect.andThen(Actions.call(Seen.actions.seen, {})),
          Effect.orDie,
          Effect.flatMap((view) => Deferred.succeed(result, view)),
        );
        yield* Effect.gen(function* () {
          yield* Actions.call(Relay.actions.later, {});
          yield* Deferred.succeed(go, undefined);
          expect(yield* Deferred.await(result)).toStrictEqual({
            id: "p2",
            by: plugin("test/relay"),
            root: plugin("test/relay"),
          });
        }).pipe(Effect.provide(probe({ plugins: [seen, relay(background)], requires: [Relay] })));
      }),
  );

  it.effect(
    "gives invalid for a value no JSON holds, cast past the type of an action that takes no input",
    () =>
      Effect.gen(function* () {
        const loop: Array<unknown> = [];
        loop.push(loop);
        for (const [given, shown] of [
          [1n, "1n"],
          [loop, "[[Circular]]"],
        ] as const)
          expect(
            (yield* Effect.flip(Actions.call(Seen.actions.seen, given as never))).reason,
          ).toStrictEqual(
            new Invalid({
              message: `seen_seen rejects its input: it takes {}, and it got ${shown}`,
            }),
          );
      }).pipe(Effect.provide(probe({ plugins: [seen], requires: [Seen] }))),
  );

  it.effect("lets a plugin call its own actions without listing itself", () =>
    Effect.gen(function* () {
      expect(yield* Actions.call(Nest.actions.nest, { left: 2 })).toBe("bottom");
    }).pipe(Effect.provide(probe({ plugins: [nest], requires: [Nest] }))),
  );

  it.effect(
    "runs a chain of 16 nested calls and gives the 17th invalid without running any action.call handler",
    () =>
      Effect.gen(function* () {
        const decided = yield* Ref.make(0);
        yield* Effect.gen(function* () {
          expect(yield* Actions.call(Nest.actions.nest, { left: 15 })).toBe("bottom");
          expect(yield* Ref.get(decided)).toBe(16);
          expect(yield* Actions.call(Nest.actions.nest, { left: 16 })).toBe(
            "Invalid: nest_nest would make the call chain longer than 16",
          );
          expect(yield* Ref.get(decided)).toBe(32);
        }).pipe(Effect.provide(probe({ plugins: [nest, counter(decided)], requires: [Nest] })));
      }),
  );

  it.effect("gives the 17th call invalid before it encodes its input", () =>
    Effect.gen(function* () {
      const encoded = yield* Deferred.make<void>();
      const Plunge = Plugin.api("test/plunge", {
        actions: {
          plunge: Action.query({
            description: "Call itself `left` more times; encoding a left of 0 never ends.",
            input: Schema.Struct({
              left: Schema.Int.pipe(
                Schema.decodeTo(Schema.Int, {
                  decode: SchemaGetter.passthrough(),
                  encode: SchemaGetter.transformEffect((left: number) =>
                    left === 0
                      ? Deferred.succeed(encoded, undefined).pipe(Effect.andThen(Effect.never))
                      : Effect.succeed(left),
                  ),
                }),
              ),
            }),
            output: Schema.String,
          }),
        },
      });
      const plunge = Plugin.define(Plunge, {
        setup: () =>
          Effect.succeed({
            plunge: {
              run: ({ left }: { readonly left: number }) =>
                Actions.call(Plunge.actions.plunge, { left: left - 1 }).pipe(
                  Effect.catchTag("ActionFailed", (error) =>
                    Effect.succeed(`${error.reason._tag}: ${error.reason.message}`),
                  ),
                ),
            },
          }),
      });
      yield* Effect.gen(function* () {
        expect(
          yield* Effect.raceFirst(
            Actions.call(Plunge.actions.plunge, { left: 16 }),
            Effect.as(Deferred.await(encoded), "call 17 encoded its input"),
          ),
        ).toBe("Invalid: plunge_plunge would make the call chain longer than 16");
      }).pipe(Effect.provide(probe({ plugins: [plunge], requires: [Plunge] })));
    }),
  );

  it.effect(
    "dies with UndeclaredDependency when the target is in neither requires nor optional",
    () =>
      Effect.gen(function* () {
        const undeclared = new Core.UndeclaredDependency({
          caller: probeId.id,
          target: Echo.id,
        });
        expect(yield* defectOf(Actions.call(Echo.actions.echo, { text: "Hi" }))).toStrictEqual(
          undeclared,
        );
        expect(yield* defectOf(Actions.find(Echo.actions.echo))).toStrictEqual(undeclared);
      }).pipe(Effect.provide(probe({ plugins: [echo] }))),
  );

  it.effect(
    "fails with invalid for an optional plugin that is not loaded, which find reports as None",
    () =>
      Effect.gen(function* () {
        expect(Option.isNone(yield* Actions.find(Echo.actions.echo))).toBe(true);
        expect(yield* settled(Actions.call(Echo.actions.echo, { text: "Hi" }))).toBe(
          "Invalid: test/echo is not loaded, so echo_echo cannot run",
        );
      }).pipe(Effect.provide(probe({ optional: [Echo] }))),
  );

  it.effect(
    "never runs another plugin's action of the same name for an optional plugin that is not loaded",
    () =>
      Effect.gen(function* () {
        const ran = yield* Ref.make(0);
        const present = Plugin.define(Present, {
          setup: () =>
            Effect.succeed({
              run: {
                run: () =>
                  Effect.as(
                    Ref.update(ran, (n) => n + 1),
                    {},
                  ),
              },
            }),
        });
        yield* Effect.gen(function* () {
          expect(Option.isNone(yield* Actions.find(Absent.actions.run))).toBe(true);
          expect(yield* settled(Actions.call(Absent.actions.run, {}))).toBe(
            "Invalid: test/absent is not loaded, so shared_run cannot run",
          );
          expect(yield* Ref.get(ran)).toBe(0);
        }).pipe(Effect.provide(probe({ plugins: [present], optional: [Absent] })));
      }),
  );

  it.effect("find gives an optional plugin's loaded action as a typed call", () =>
    Effect.gen(function* () {
      const found = yield* Actions.find(Echo.actions.echo);
      if (Option.isNone(found)) return expect.unreachable("test/echo is loaded");
      expect(yield* found.value({ text: "Hi" })).toStrictEqual({ text: "Hi" });
    }).pipe(Effect.provide(probe({ plugins: [echo], optional: [Echo] }))),
  );

  it.effect("skips a plugin's own action.call handlers for the calls that plugin makes", () =>
    Effect.gen(function* () {
      expect(yield* settled(Actions.call(Echo.actions.echo, { text: "Hi" }))).toBe(
        "Denied: echo is guarded",
      );
      expect(yield* Actions.call(Guard.actions.echo, { text: "Hi" })).toStrictEqual({
        text: "Hi",
      });
    }).pipe(Effect.provide(probe({ plugins: [echo, guard], requires: [Echo, Guard] }))),
  );

  it.effect(
    "gives a call made inside an action.call handler the call being decided as its parent",
    () =>
      Effect.gen(function* () {
        const result = yield* Deferred.make<unknown>();
        const watch = Plugin.define(Plugin.api("test/watch", {}), {
          requires: [Seen],
          setup: () =>
            Hooks.actionCall.on(
              { _tag: "Eq", target: "/action", is: "echo_echo" },
              (_call, input) =>
                Actions.call(Seen.actions.seen, {}).pipe(
                  Effect.flatMap((view) => Deferred.succeed(result, view)),
                  Effect.as(Decision.continue(input)),
                ),
            ),
        });
        yield* Effect.gen(function* () {
          yield* Actions.call(Echo.actions.echo, { text: "Hi" });
          expect(yield* Deferred.await(result)).toStrictEqual({
            id: "p1/1",
            by: plugin("test/watch"),
            root: probeId,
            parent: "p1",
          });
        }).pipe(Effect.provide(probe({ plugins: [seen, echo, watch], requires: [Echo] })));
      }),
  );

  it.effect("ends a call made inside a handler when its parent call times out", () =>
    Effect.gen(function* () {
      const finished = yield* Ref.make(false);
      yield* Effect.gen(function* () {
        const outer = yield* Effect.forkChild(settled(Actions.call(Wait.actions.inner, {})));
        yield* TestClock.adjust("1 second");
        expect(yield* Fiber.join(outer)).toBe(
          "Timeout: wait_inner ran longer than 1s; it may or may not have taken effect",
        );
        yield* TestClock.adjust("1 hour");
        expect(yield* Ref.get(finished)).toBe(false);
      }).pipe(Effect.provide(probe({ plugins: [wait(finished, Effect.void)], requires: [Wait] })));
    }),
  );

  it.effect(
    "ends a call made by work its parent forked when the parent ends, interrupting its caller",
    () =>
      Effect.gen(function* () {
        const finished = yield* Ref.make(false);
        const result = yield* Deferred.make<Exit.Exit<unknown, ActionFailed>>();
        const forked = Effect.exit(Actions.call(Wait.actions.slow, {})).pipe(
          Effect.flatMap((exit) => Deferred.succeed(result, exit)),
        );
        yield* Effect.gen(function* () {
          const outer = yield* Effect.forkChild(settled(Actions.call(Wait.actions.fork, {})));
          yield* TestClock.adjust("1 second");
          expect(yield* Fiber.join(outer)).toBe(
            "Timeout: wait_fork ran longer than 1s; it may or may not have taken effect",
          );
          expect(interruptedOnly(yield* Deferred.await(result))).toBe(true);
          yield* TestClock.adjust("1 hour");
          expect(yield* Ref.get(finished)).toBe(false);
        }).pipe(Effect.provide(probe({ plugins: [wait(finished, forked)], requires: [Wait] })));
      }),
  );

  it.effect(
    "ends a call made while its parent ran when the parent ends, even before the call's input is encoded",
    () =>
      Effect.gen(function* () {
        const encoding = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();
        const result = yield* Deferred.make<Exit.Exit<unknown, ActionFailed>>();
        const ran = yield* Ref.make(0);
        const Lag = Plugin.api("test/lag", {
          actions: {
            slow: Action.command({
              description: "Run once its input is encoded, which waits for a release.",
              input: Schema.Struct({
                text: Schema.String.pipe(
                  Schema.decodeTo(Schema.String, {
                    decode: SchemaGetter.passthrough(),
                    encode: SchemaGetter.transformEffect((text: string) =>
                      Deferred.succeed(encoding, undefined).pipe(
                        Effect.andThen(Deferred.await(release)),
                        Effect.as(text),
                      ),
                    ),
                  }),
                ),
              }),
              output: Schema.Struct({}),
            }),
            start: Action.command({
              description: "Start a call to lag_slow and return while its input is encoding.",
              output: Schema.Struct({}),
            }),
          },
        });
        const lag = Plugin.define(Lag, {
          setup: () =>
            Effect.succeed({
              slow: {
                run: () =>
                  Effect.as(
                    Ref.update(ran, (n) => n + 1),
                    {},
                  ),
              },
              start: {
                run: () =>
                  Effect.forkDetach(
                    Effect.exit(Actions.call(Lag.actions.slow, { text: "Hi" })).pipe(
                      Effect.flatMap((exit) => Deferred.succeed(result, exit)),
                    ),
                  ).pipe(Effect.andThen(Deferred.await(encoding)), Effect.as({})),
              },
            }),
        });
        yield* Effect.gen(function* () {
          yield* Actions.call(Lag.actions.start, {});
          yield* Deferred.succeed(release, undefined);
          expect(interruptedOnly(yield* Deferred.await(result))).toBe(true);
          expect(yield* Ref.get(ran)).toBe(0);
        }).pipe(Effect.provide(probe({ plugins: [lag], requires: [Lag] })));
      }),
  );

  it.effect("records the plugin whose handler sends an input as its sender", () =>
    Effect.gen(function* () {
      const s1 = sessionId("S1");
      yield* Sessions.create({ id: s1, cwd: "/work/S1" });
      yield* Actions.call(Sender.actions.send, { text: "Daily summary" }, { session: s1 });
      const [entry] = yield* Transcript.read(s1);
      expect(entry?.kind === "input" ? entry.data.from : undefined).toBe("test/sender");
    }).pipe(Effect.provide(probe({ plugins: [sender], requires: [Sender] }))),
  );
});

const interruptedOnly = (exit: Exit.Exit<unknown, unknown>) =>
  Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause);

const defectOf = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.map(Effect.exit(effect), (exit) =>
    Exit.isFailure(exit) ? Cause.squash(exit.cause) : undefined,
  );

const Present = Plugin.api("test/present", {
  actions: {
    run: Action.command({
      description: "Record that it ran.",
      name: "shared_run",
      output: Schema.Struct({}),
    }),
  },
});

const Absent = Plugin.api("test/absent", {
  actions: {
    run: Action.command({
      description: "An action of a plugin the test leaves out, named like test/present's.",
      name: "shared_run",
      output: Schema.Struct({}),
    }),
  },
});

const Nest = Plugin.api("test/nest", {
  actions: {
    nest: Action.query({
      description: "Call itself `left` more times.",
      input: Schema.Struct({ left: Schema.Int }),
      output: Schema.String,
    }),
  },
});

const nest = Plugin.define(Nest, {
  setup: () =>
    Effect.succeed({
      nest: {
        run: ({ left }: { readonly left: number }): Effect.Effect<string, never, Actions> =>
          left === 0
            ? Effect.succeed("bottom")
            : Actions.call(Nest.actions.nest, { left: left - 1 }).pipe(
                Effect.catchTag("ActionFailed", (error) =>
                  Effect.succeed(`${error.reason._tag}: ${error.reason.message}`),
                ),
              ),
      },
    }),
});

const counter = (decided: Ref.Ref<number>) =>
  Plugin.define(Plugin.api("test/counter", {}), {
    setup: () =>
      Hooks.actionCall.on({ _tag: "Exists", target: "/action" }, (_call, input) =>
        Effect.as(
          Ref.update(decided, (n) => n + 1),
          Decision.continue(input),
        ),
      ),
  });

const Guard = Plugin.api("test/guard", {
  actions: {
    echo: Action.command({
      description: "Call echo_echo.",
      input: Schema.Struct({ text: Schema.String }),
      output: Schema.Struct({ text: Schema.String }),
    }),
  },
});

const guard = Plugin.define(Guard, {
  requires: [Echo],
  setup: () =>
    Effect.gen(function* () {
      yield* Hooks.actionCall.on({ _tag: "Eq", target: "/action", is: "echo_echo" }, () =>
        Effect.succeed(Decision.block("echo is guarded")),
      );
      return { echo: { run: (input) => Actions.call(Echo.actions.echo, input) } };
    }),
});

const Wait = Plugin.api("test/wait", {
  actions: {
    slow: Action.command({
      description: "Take a minute.",
      output: Schema.Struct({}),
    }),
    inner: Action.command({
      description: "Call wait_slow.",
      timeout: Duration.seconds(1),
      output: Schema.Struct({}),
    }),
    fork: Action.command({
      description: "Fork work that calls wait_slow, then wait forever.",
      timeout: Duration.seconds(1),
      output: Schema.Struct({}),
    }),
  },
});

const wait = (finished: Ref.Ref<boolean>, forked: Effect.Effect<void, never, Actions>) =>
  Plugin.define(Wait, {
    setup: () =>
      Effect.succeed({
        slow: {
          run: () =>
            Effect.sleep("1 minute").pipe(Effect.andThen(Ref.set(finished, true)), Effect.as({})),
        },
        inner: { run: () => Actions.call(Wait.actions.slow, {}) },
        fork: { run: () => Effect.forkDetach(forked).pipe(Effect.andThen(Effect.never)) },
      }),
  });

const Sender = Plugin.api("test/sender", {
  actions: {
    send: Action.command({
      description: "Send an input to the call's session.",
      session: true,
      input: Schema.Struct({ text: Schema.String }),
      output: Schema.Struct({}),
    }),
  },
});

const sender = Plugin.define(Sender, {
  setup: () =>
    Effect.succeed({
      send: {
        run: ({ text }, call) =>
          Sessions.send(call.session, { id: InputId.make(ulid("N1")), text }).pipe(
            Effect.orDie,
            Effect.as({}),
          ),
      },
    }),
});
