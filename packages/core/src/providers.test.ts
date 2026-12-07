import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import {
  Action,
  Actions,
  Lifecycle,
  Plugin,
  type Provider,
  Providers,
  Sessions,
} from "@pico/plugin-api";
import { input, sessionId } from "../test/fixtures.ts";
import { Seen, seen } from "../test/plugins.ts";
import { loadDefect, probe, statusesOf } from "../test/probe.ts";
import {
  linesOf,
  model,
  models,
  reply,
  runEnds,
  scripted,
  text,
  transcriptOnce,
} from "../test/scripted.ts";
import { errorWithMessage, noPrototype } from "../test/unprintable.ts";

const s1 = sessionId("S1");

const firstRun = Effect.gen(function* () {
  yield* Sessions.create({ id: s1, cwd: "/work/S1" });
  yield* Sessions.send(s1, input("N1", "Is the printer back?"));
  return yield* transcriptOnce(s1, runEnds(1));
});

const errorLogs = <A, E, R>(body: (logs: ReadonlyArray<string>) => Effect.Effect<A, E, R>) => {
  const logs: string[] = [];
  const collector = Logger.make<unknown, void>(({ logLevel, message }) => {
    if (logLevel === "Error") logs.push(String(Array.isArray(message) ? message[0] : message));
  });
  return Effect.provide(body(logs), Logger.layer([collector]));
};

describe("a provider", () => {
  it.effect("gets the model calls whose Context names it in context.model.provider", () =>
    Effect.gen(function* () {
      const [chosen, other] = [yield* scripted("chosen"), yield* scripted("other")];
      const Other = Plugin.api("test/other", {});
      yield* chosen.answer(reply(text("Yes, it printed a test page.")));
      const entries = yield* firstRun.pipe(
        Effect.provide(
          probe({
            plugins: [
              chosen.plugin,
              Plugin.define(Other, { setup: other.plugin.setup }),
              models({ provider: "chosen", model: "chosen-1" }),
            ],
          }),
        ),
      );
      expect(linesOf(entries)).toStrictEqual([
        "input Is the printer back?",
        "run-start",
        "Reply Yes, it printed a test page.",
        "run-end Done",
      ]);
      expect(chosen.received.map((context) => context.model)).toStrictEqual([
        { provider: "chosen", model: "chosen-1" },
      ]);
      expect(other.received).toStrictEqual([]);
    }),
  );

  it.effect("runs with the services of the plugin that registered it", () =>
    Effect.gen(function* () {
      const calls: Array<unknown> = [];
      const Caller = Plugin.api("test/caller", {});
      const provider: Provider = {
        call: () =>
          Actions.call(Seen.actions.seen, {}).pipe(
            Effect.tap((view) => Effect.sync(() => calls.push(view.by))),
            Effect.as(reply(text("Done."))),
            Effect.orDie,
          ),
      };
      const caller = Plugin.define(Caller, {
        requires: [Seen],
        setup: () => Providers.register(model.provider, provider),
      });
      yield* firstRun.pipe(Effect.provide(probe({ plugins: [seen, caller, models()] })));
      expect(calls).toStrictEqual([{ _tag: "Plugin", id: "test/caller" }]);
    }),
  );

  it.effect("that dies gives an Error Rejected entry with the defect's message, and a log", () =>
    errorLogs((logs) =>
      Effect.gen(function* () {
        const provider = yield* scripted();
        yield* provider.answer(Effect.die(new Error("socket hang up")));
        const entries = yield* firstRun.pipe(
          Effect.provide(probe({ plugins: [provider.plugin, models()] })),
        );
        expect(linesOf(entries)).toStrictEqual([
          "input Is the printer back?",
          "run-start",
          "Error Rejected",
          "run-end Failed: socket hang up",
        ]);
        expect(entries[2]?.data).toStrictEqual({
          _tag: "Error",
          model,
          seen: entries[1]?.seq,
          error: { _tag: "Rejected", message: "socket hang up" },
        });
        expect(logs).toStrictEqual(["the provider scripted returned no result"]);
      }),
    ),
  );

  it.effect.each([
    {
      kind: "an object with no prototype",
      defect: noPrototype({ reason: "socket hang up" }),
      says: '{"reason":"socket hang up"}',
    },
    {
      kind: "an Error whose message getter throws",
      defect: errorWithMessage(() => {
        throw new Error("the message is on a disk that is gone");
      }),
      says: "a defect that cannot be printed",
    },
  ])(
    "that dies with $kind gives an Error Rejected entry with text, under a logger that prints the cause",
    ({ defect, says }) => {
      const logs: Array<string> = [];
      const printed = Logger.map(Logger.formatSimple, (line) => {
        logs.push(line);
      });
      return Effect.gen(function* () {
        const provider = yield* scripted();
        yield* provider.answer(Effect.die(defect));
        const entries = yield* firstRun.pipe(
          Effect.provide(probe({ plugins: [provider.plugin, models()] })),
        );
        expect(linesOf(entries)).toStrictEqual([
          "input Is the printer back?",
          "run-start",
          "Error Rejected",
          `run-end Failed: ${says}`,
        ]);
        expect(entries[2]?.data).toStrictEqual({
          _tag: "Error",
          model,
          seen: entries[1]?.seq,
          error: { _tag: "Rejected", message: says },
        });
        expect(logs).toHaveLength(1);
        expect(logs[0]).toContain("the provider scripted returned no result");
      }).pipe(Effect.provide(Logger.layer([printed])));
    },
  );

  it.effect("that interrupts itself gives an Error Rejected entry, and a log", () =>
    errorLogs((logs) =>
      Effect.gen(function* () {
        const provider = yield* scripted();
        yield* provider.answer(Effect.interrupt, reply(text("Yes.")));
        const { entries, next } = yield* Effect.gen(function* () {
          const entries = yield* firstRun;
          yield* Sessions.send(s1, input("N2", "And now?"));
          return { entries, next: yield* transcriptOnce(s1, runEnds(2)) };
        }).pipe(Effect.provide(probe({ plugins: [provider.plugin, models()] })));
        expect(linesOf(entries)).toStrictEqual([
          "input Is the printer back?",
          "run-start",
          "Error Rejected",
          "run-end Failed: the provider scripted was interrupted",
        ]);
        expect(linesOf(next).slice(4)).toStrictEqual([
          "input And now?",
          "run-start",
          "Reply Yes.",
          "run-end Done",
        ]);
        expect(logs).toStrictEqual(["the provider scripted returned no result"]);
      }),
    ),
  );
});

describe("an action handler", () => {
  it.effect("has no Providers service, so a plugin cannot call or register a provider", () =>
    Effect.gen(function* () {
      const Peek = Plugin.api("test/peek", {
        actions: {
          providers: Action.query({
            description: "Say whether this handler can reach Providers.",
            output: Schema.Struct({ reachable: Schema.Boolean }),
          }),
        },
      });
      const peek = Plugin.define(Peek, {
        setup: () =>
          Effect.succeed({
            providers: {
              run: () =>
                Effect.map(Effect.serviceOption(Providers), (found) => ({
                  reachable: Option.isSome(found),
                })),
            },
          }),
      });
      const provider = yield* scripted();
      expect(
        yield* Actions.call(Peek.actions.providers, {}).pipe(
          Effect.provide(probe({ plugins: [provider.plugin, peek], requires: [Peek] })),
        ),
      ).toStrictEqual({ reachable: false });
    }),
  );
});

describe("a run without a provider for its model", () => {
  it.effect("ends Failed with no model selected when no plugin set context.model", () =>
    Effect.gen(function* () {
      const provider = yield* scripted();
      expect(
        linesOf(yield* firstRun.pipe(Effect.provide(probe({ plugins: [provider.plugin] })))),
      ).toStrictEqual([
        "input Is the printer back?",
        "run-start",
        "run-end Failed: no model selected",
      ]);
      expect(provider.received).toStrictEqual([]);
    }),
  );

  it.effect("ends Failed naming the provider when none is registered under that name", () =>
    Effect.gen(function* () {
      const provider = yield* scripted();
      expect(
        linesOf(
          yield* firstRun.pipe(
            Effect.provide(
              probe({
                plugins: [provider.plugin, models({ provider: "mistral", model: "large" })],
              }),
            ),
          ),
        ),
      ).toStrictEqual([
        "input Is the printer back?",
        "run-start",
        "run-end Failed: no provider named mistral is registered",
      ]);
      expect(provider.received).toStrictEqual([]);
    }),
  );
});

describe("provider registration", () => {
  const Second = Plugin.api("test/second", {});

  it.effect(
    "ends the load with a defect when two plugins that do not yield register one name",
    () =>
      Effect.gen(function* () {
        const [first, second] = [yield* scripted(), yield* scripted()];
        expect(
          yield* loadDefect({
            plugins: [first.plugin, Plugin.define(Second, { setup: second.plugin.setup })],
          }),
        ).toBe("died: the provider scripted is registered by both test/scripted and test/second");
      }),
  );

  it.effect(
    "turns off after its setup a plugin that yields and registers a name another plugin registers, and calls the other's provider",
    () =>
      Effect.gen(function* () {
        const [kept, yielding] = [yield* scripted(), yield* scripted()];
        yield* kept.answer(reply(text("from the plugin that stays")));
        yield* yielding.answer(reply(text("from the plugin that yields")));
        const options = {
          plugins: [kept.plugin, models()],
          yielding: [Plugin.define(Second, { setup: yielding.plugin.setup })],
        };
        expect((yield* statusesOf(options))["test/second"]).toStrictEqual({
          _tag: "Off",
          reason: { _tag: "DuplicateProvider", provider: "scripted", plugins: ["test/scripted"] },
        });
        expect(linesOf(yield* firstRun.pipe(Effect.provide(probe(options))))).toContain(
          "Reply from the plugin that stays",
        );
        expect(yielding.received).toStrictEqual([]);
      }),
  );

  it.effect(
    "turns off every plugin when only plugins that yield register one name, and a plugin that yields and registers a name twice",
    () =>
      Effect.gen(function* () {
        const [second, third] = [yield* scripted(), yield* scripted()];
        const Third = Plugin.api("test/third", {});
        const twice = Plugin.define(Plugin.api("test/twice", {}), {
          setup: () => Effect.andThen(second.plugin.setup({}), third.plugin.setup({})),
        });
        const duplicate = (plugins: ReadonlyArray<string>) => ({
          _tag: "Off",
          reason: { _tag: "DuplicateProvider", provider: "scripted", plugins },
        });
        const statuses = yield* statusesOf({
          yielding: [
            Plugin.define(Second, { setup: second.plugin.setup }),
            Plugin.define(Third, { setup: third.plugin.setup }),
          ],
        });
        expect([statuses["test/second"], statuses["test/third"]]).toStrictEqual([
          duplicate(["test/third"]),
          duplicate(["test/second"]),
        ]);
        expect((yield* statusesOf({ yielding: [twice] }))["test/twice"]).toStrictEqual(
          duplicate([]),
        );
      }),
  );

  it.effect(
    "drops the provider of a plugin that ends Off, so another plugin may take its name",
    () =>
      Effect.gen(function* () {
        const [broken, working] = [yield* scripted(), yield* scripted()];
        yield* broken.answer(reply(text("from the broken plugin")));
        yield* working.answer(reply(text("from the working plugin")));
        const plugins = [
          Plugin.define(Plugin.api("test/broken", {}), {
            setup: () =>
              Effect.andThen(broken.plugin.setup({}), Effect.fail("its config file is missing")),
          }),
          Plugin.define(Second, { setup: working.plugin.setup }),
          models(),
        ];
        expect((yield* statusesOf({ plugins }))["test/broken"]?._tag).toBe("Off");
        expect(linesOf(yield* firstRun.pipe(Effect.provide(probe({ plugins }))))).toContain(
          "Reply from the working plugin",
        );
        expect(broken.received).toStrictEqual([]);
      }),
  );

  it.effect("dies when it happens after startup finished", () =>
    Effect.gen(function* () {
      const provider = yield* scripted();
      const late = yield* Deferred.make<Exit.Exit<void>>();
      const Late = Plugin.api("test/late", {});
      const lateRegistration = Plugin.define(Late, {
        setup: () =>
          Effect.gen(function* () {
            const providers = yield* Providers;
            yield* Lifecycle.afterStartup(
              Effect.flatMap(
                Effect.exit(providers.register("late", { call: () => Effect.never })),
                (exit) => Deferred.succeed(late, exit),
              ),
            );
          }),
      });
      const exit = yield* Deferred.await(late).pipe(
        Effect.provide(probe({ plugins: [provider.plugin, lateRegistration] })),
      );
      expect(exit).toStrictEqual(
        Exit.die(
          "test/late registered the provider late after startup finished; register providers in setup",
        ),
      );
    }),
  );
});
