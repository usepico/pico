import { describe, expect, it } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import {
  Action,
  Actions,
  type Context,
  type ContextHook,
  type HandlerOptions,
  Hooks,
  Plugin,
  PluginId,
  Sessions,
  Transcript,
} from "@pico/plugin-api";
import { input, sessionId } from "../test/fixtures.ts";
import { Echo, echo } from "../test/plugins.ts";
import { loadDefect, probe, statusesOf } from "../test/probe.ts";
import {
  call,
  linesOf,
  model,
  models,
  reply,
  runEnds,
  scripted,
  text,
  transcriptOnce,
} from "../test/scripted.ts";

const s1 = sessionId("S1");
const s2 = sessionId("S2");

const A = Plugin.api("test/a", {});
const B = Plugin.api("test/b", {});
const C = Plugin.api("test/c", {});
type Api = typeof A | typeof B | typeof C;

const withSystem = (context: Context, key: string): Context => ({
  ...context,
  system: [...context.system, { key, text: `${key} was here` }],
});

const hooked = (
  api: Api,
  hooks: ReadonlyArray<readonly [hook: ContextHook, options?: HandlerOptions]>,
  requires: ReadonlyArray<typeof Echo | typeof Sender> = [],
) =>
  Plugin.define(api, {
    requires,
    setup: () => Effect.forEach(hooks, ([hook, options]) => Hooks.context(hook, options)),
  });

const marking = (log: Array<string>, tag: string): ContextHook => ({
  init: (context) =>
    Effect.sync(() => {
      log.push(`init ${tag} after [${context.system.map(({ key }) => key).join(" ")}]`);
      return withSystem(context, tag);
    }),
  entry: (context, entry) =>
    Effect.sync(() => {
      log.push(`entry ${tag} ${entry.kind} with ${context.messages.length} messages`);
      return context;
    }),
});

const oneCall = (
  plugins: Parameters<typeof probe>[0]["plugins"],
  yielding: Parameters<typeof probe>[0]["yielding"] = [],
) =>
  Effect.gen(function* () {
    const provider = yield* scripted();
    yield* provider.answer(reply(text("Done.")));
    yield* Effect.gen(function* () {
      yield* Sessions.create({ id: s1, cwd: "/work/S1" });
      yield* Sessions.send(s1, input("N1", "Is the printer back?"));
      yield* transcriptOnce(s1, runEnds(1));
    }).pipe(
      Effect.provide(probe({ plugins: [provider.plugin, models(), ...(plugins ?? [])], yielding })),
    );
    return provider.received;
  });

const warnings = <A, E, R>(body: (logs: ReadonlyArray<string>) => Effect.Effect<A, E, R>) => {
  const logs: string[] = [];
  const collector = Logger.make<unknown, void>(({ logLevel, message }) => {
    if (logLevel === "Warn") logs.push(String(Array.isArray(message) ? message[0] : message));
  });
  return Effect.provide(body(logs), Logger.layer([collector]));
};

const at = (id: string) => [PluginId.make(id)];

describe("context hooks", () => {
  it.effect(
    'run in action.call handler order: by plugin id, before and after, "*" groups, then registration order',
    () =>
      Effect.gen(function* () {
        const log: Array<string> = [];
        const received = yield* oneCall([
          hooked(A, [
            [marking(log, "a-last"), { after: "*" }],
            [marking(log, "a-first"), { before: "*" }],
          ]),
          hooked(B, [[marking(log, "b1")], [marking(log, "b2")]]),
          hooked(C, [[marking(log, "c"), { before: at("test/b") }]]),
        ]);
        expect(log.filter((line) => line.startsWith("init"))).toStrictEqual([
          "init a-first after []",
          "init c after [a-first]",
          "init b1 after [a-first c]",
          "init b2 after [a-first c b1]",
          "init a-last after [a-first c b1 b2]",
        ]);
        expect(received[0]?.system.map(({ key }) => key)).toStrictEqual([
          "a-first",
          "c",
          "b1",
          "b2",
          "a-last",
        ]);
      }),
  );

  it.effect(
    "run every init once per load, then apply each entry in seq order, the core's conversion before each entry hook",
    () =>
      Effect.gen(function* () {
        const log: Array<string> = [];
        yield* oneCall([hooked(A, [[marking(log, "a")]]), hooked(B, [[marking(log, "b")]])]);
        expect(log).toStrictEqual([
          "init a after []",
          "init b after [a]",
          "entry a input with 1 messages",
          "entry b input with 1 messages",
          "entry a run-start with 1 messages",
          "entry b run-start with 1 messages",
          "entry a model-result with 2 messages",
          "entry b model-result with 2 messages",
        ]);
      }),
  );
});

describe("a context hook order conflict", () => {
  const plain = marking([], "x");

  it.effect(
    "among plugins that do not yield ends the load with a defect, for a cycle or a group contradiction",
    () =>
      Effect.gen(function* () {
        expect(
          yield* loadDefect({
            plugins: [
              hooked(A, [[plain, { after: at("test/b") }]]),
              hooked(B, [[plain, { after: at("test/a") }]]),
            ],
          }),
        ).toBe("died: the context handlers of test/a, test/b order each other in a cycle");
        expect(
          yield* loadDefect({
            plugins: [
              hooked(A, [[plain, { after: "*", before: at("test/b") }]]),
              hooked(B, [[plain]]),
            ],
          }),
        ).toBe(
          'died: the context handlers of test/a, test/b ask for an order their groups ("*") contradict',
        );
      }),
  );

  it.effect(
    "turns off after its setup a plugin that yields, so its hooks never run, and keeps on the one that does not",
    () =>
      Effect.gen(function* () {
        const log: Array<string> = [];
        const a = hooked(A, [[marking(log, "a"), { before: "*" }]]);
        const b = hooked(B, [[marking(log, "b"), { before: at("test/a") }]]);
        expect((yield* statusesOf({ plugins: [a], yielding: [b] }))["test/b"]).toStrictEqual({
          _tag: "Off",
          reason: {
            _tag: "HookOrder",
            hook: "context",
            conflict: "wildcard",
            plugins: ["test/a"],
          },
        });
        yield* oneCall([a], [b]);
        expect(log.filter((line) => line.startsWith("init"))).toStrictEqual(["init a after []"]);
      }),
  );
});

const initOnly = (init: ContextHook["init"]): ContextHook => ({
  init,
  entry: (context) => Effect.succeed(context),
});

describe("a context hook that fails", () => {
  it.effect(
    "by failing, dying, interrupting itself or running past the core's 10 seconds leaves the Context it was given, and is logged",
    () =>
      warnings((logs) =>
        Effect.gen(function* () {
          const provider = yield* scripted();
          yield* provider.answer(reply(text("Done.")));
          const stuck = yield* Deferred.make<void>();
          const D = Plugin.api("test/d", {});
          const F = Plugin.api("test/f", {});
          const I = Plugin.api("test/i", {});
          const T = Plugin.api("test/t", {});
          const plugins = [
            provider.plugin,
            models(),
            hooked(A, [[marking([], "a")]]),
            Plugin.define(D, {
              setup: () =>
                Hooks.context(
                  initOnly((context) =>
                    Effect.andThen(Effect.succeed(withSystem(context, "d")), Effect.die("broken")),
                  ),
                ),
            }),
            Plugin.define(F, {
              setup: () =>
                Hooks.context({
                  init: () => Effect.fail("the instructions file is unreadable"),
                  entry: (context, entry) =>
                    entry.kind === "input"
                      ? Effect.fail("the image store is down")
                      : Effect.succeed(context),
                }),
            }),
            Plugin.define(I, {
              setup: () =>
                Hooks.context(
                  initOnly((context) => Effect.as(Effect.interrupt, withSystem(context, "i"))),
                ),
            }),
            Plugin.define(T, {
              setup: () =>
                Hooks.context(
                  initOnly((context) =>
                    Effect.andThen(
                      Deferred.succeed(stuck, undefined),
                      Effect.as(Effect.never, withSystem(context, "t")),
                    ),
                  ),
                ),
            }),
          ];
          yield* Effect.gen(function* () {
            yield* Sessions.create({ id: s1, cwd: "/work/S1" });
            yield* Sessions.send(s1, input("N1", "Is the printer back?"));
            yield* Deferred.await(stuck);
            yield* TestClock.adjust("9999 millis");
            expect(provider.received).toStrictEqual([]);
            yield* TestClock.adjust("1 milli");
            yield* transcriptOnce(s1, runEnds(1));
          }).pipe(Effect.provide(probe({ plugins })));
          const [sent] = provider.received;
          expect(sent?.system.map(({ key }) => key)).toStrictEqual(["a"]);
          expect(sent?.messages.map(({ role }) => role)).toStrictEqual(["user"]);
          expect(logs).toStrictEqual([
            "the context.init hook of test/d failed; the Context keeps what it had before the hook",
            "the context.init hook of test/f failed; the Context keeps what it had before the hook",
            "the context.init hook of test/i failed; the Context keeps what it had before the hook",
            "the context.init hook of test/t failed; the Context keeps what it had before the hook",
            "the context.entry hook of test/f failed; the Context keeps what it had before the hook",
          ]);
        }),
      ),
  );

  it.effect("only after the timeout it declares, when it declares one", () =>
    Effect.gen(function* () {
      const provider = yield* scripted();
      yield* provider.answer(reply(text("Done.")));
      const started = yield* Deferred.make<void>();
      const summarizing = hooked(A, [
        [
          initOnly((context) =>
            Deferred.succeed(started, undefined).pipe(
              Effect.andThen(Effect.sleep("2 minutes")),
              Effect.as(withSystem(context, "summary")),
            ),
          ),
          { timeout: Duration.minutes(3) },
        ],
      ]);
      yield* Effect.gen(function* () {
        yield* Sessions.create({ id: s1, cwd: "/work/S1" });
        yield* Sessions.send(s1, input("N1", "Is the printer back?"));
        yield* Deferred.await(started);
        yield* TestClock.adjust("2 minutes");
        yield* transcriptOnce(s1, runEnds(1));
      }).pipe(Effect.provide(probe({ plugins: [provider.plugin, models(), summarizing] })));
      expect(provider.received[0]?.system.map(({ key }) => key)).toStrictEqual(["summary"]);
    }),
  );
});

const Sender = Plugin.api("test/sender", {
  actions: {
    send: Action.command({
      description: "Send a note to the inbox session.",
      expose: "eager",
      output: Schema.Struct({}),
    }),
  },
});

const sender = Plugin.define(Sender, {
  setup: () =>
    Effect.succeed({
      send: {
        run: () => Effect.as(Sessions.send(s2, input("M1", "A note")).pipe(Effect.orDie), {}),
      },
    }),
});

describe("Sessions.send inside a context hook", () => {
  it.effect(
    "dies, also through an action the hook calls, so nothing is appended and the hook's change is dropped",
    () =>
      Effect.gen(function* () {
        const provider = yield* scripted();
        yield* provider.answer(reply(call("c1", "sender_send", {})), reply(text("Sent.")));
        const plugins = [
          provider.plugin,
          models(model, s1),
          echo,
          sender,
          hooked(A, [
            [
              initOnly((context) =>
                Effect.as(Sessions.send(s2, input("M2", "From init")), withSystem(context, "a")),
              ),
            ],
          ]),
          hooked(
            B,
            [
              [
                {
                  init: (context) => Effect.succeed(context),
                  entry: (context, entry) =>
                    entry.kind === "run-start"
                      ? Effect.as(Actions.call(Sender.actions.send, {}), withSystem(context, "b"))
                      : Effect.succeed(context),
                },
              ],
            ],
            [Sender],
          ),
          hooked(
            C,
            [
              [
                initOnly((context) =>
                  Effect.map(Actions.call(Echo.actions.echo, { text: "c" }), ({ text }) =>
                    withSystem(context, text),
                  ),
                ),
              ],
            ],
            [Echo],
          ),
        ];
        const defects: string[] = [];
        const collector = Logger.make<unknown, void>(({ cause }) => {
          for (const reason of cause.reasons)
            if (Cause.isDieReason(reason)) defects.push(String(reason.defect));
        });
        const { own, inbox } = yield* Effect.gen(function* () {
          yield* Sessions.create({ id: s1, cwd: "/work/S1" });
          yield* Sessions.create({ id: s2, cwd: "/work/inbox" });
          yield* Sessions.send(s1, input("N1", "Send a note to my inbox."));
          return {
            own: yield* transcriptOnce(s1, runEnds(1)),
            inbox: yield* Transcript.read(s2),
          };
        }).pipe(Effect.provide(probe({ plugins }).pipe(Layer.provide(Logger.layer([collector])))));
        expect(
          provider.received.map((context) => context.system.map(({ key }) => key)),
        ).toStrictEqual([["c"], ["c"]]);
        expect(linesOf(own)).toContain("result c1 {}");
        expect(linesOf(inbox).slice(0, 1)).toStrictEqual(["input A note"]);
        expect(inbox.filter((entry) => entry.kind === "input")).toHaveLength(1);
        expect(new Set(defects)).toStrictEqual(
          new Set(
            ["test/a", "test/sender"].map(
              (from) =>
                `${from} cannot send an input from inside a context hook: a context hook cannot append to pico.db; send it outside the hook`,
            ),
          ),
        );
      }),
  );

  it.effect("goes through from work the hook started once the hook has returned", () =>
    Effect.gen(function* () {
      const provider = yield* scripted();
      yield* provider.answer(reply(text("Noted.")));
      const go = yield* Deferred.make<void>();
      const sent = yield* Deferred.make<void>();
      const Later = Plugin.api("test/later", {
        actions: {
          later: Action.command({
            description: "Send a note to the inbox once the printer is back.",
            output: Schema.Struct({}),
          }),
        },
      });
      const later = Plugin.define(Later, {
        setup: () =>
          Effect.succeed({
            later: {
              run: () =>
                Effect.as(
                  Effect.forkDetach(
                    Deferred.await(go).pipe(
                      Effect.andThen(Sessions.send(s2, input("M3", "The printer is back"))),
                      Effect.exit,
                      Effect.andThen(Deferred.succeed(sent, undefined)),
                    ),
                  ),
                  {},
                ),
            },
          }),
      });
      let started = false;
      const starter = Plugin.define(A, {
        requires: [Later],
        setup: () =>
          Hooks.context(
            initOnly((context) => {
              if (started) return Effect.succeed(context);
              started = true;
              return Effect.as(Actions.call(Later.actions.later, {}), context);
            }),
          ),
      });
      const inbox = yield* Effect.gen(function* () {
        yield* Sessions.create({ id: s1, cwd: "/work/S1" });
        yield* Sessions.create({ id: s2, cwd: "/work/inbox" });
        yield* Sessions.send(s1, input("N1", "Tell my inbox when the printer is back."));
        yield* transcriptOnce(s1, runEnds(1));
        yield* Deferred.succeed(go, undefined);
        yield* Deferred.await(sent);
        return yield* Transcript.read(s2);
      }).pipe(
        Effect.provide(probe({ plugins: [provider.plugin, models(model, s1), later, starter] })),
      );
      expect(linesOf(inbox).slice(0, 1)).toStrictEqual(["input The printer is back"]);
    }),
  );
});
