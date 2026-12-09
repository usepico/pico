import { describe, expect, it } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as TestClock from "effect/testing/TestClock";
import * as Kernel from "@pico/kernel";
import {
  Action,
  Actions,
  Hooks,
  Kernel as KernelService,
  KernelApi,
  Plugin,
  PluginData,
  PluginName,
} from "@pico/kernel-api";
import { booted, off, on, settle, statusesIn, statusesOf } from "../test/boot.ts";
import { entry, type Lines, requiring, traced } from "../test/plugins.ts";

const A = Plugin.api("test/a", {});
const B = Plugin.api("test/b", {});
const C = Plugin.api("test/c", {});
const D = Plugin.api("test/d", {});
class Secret extends Context.Service<Secret, string>()("test/Secret") {}

const callerServices = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.provideService(PluginData, PluginData.of({ dir: "/caller" })),
    Effect.provideService(
      Hooks,
      Hooks.of({ run: () => Effect.die("the caller's Hooks"), on: () => Effect.void }),
    ),
    Effect.provideService(
      Actions,
      Actions.of({
        call: () => Effect.die("the caller's Actions"),
        find: () => Effect.succeedNone,
        subscribe: () => Effect.die("the caller's Actions") as never,
      }),
    ),
    Effect.provideService(
      KernelService,
      KernelService.of({
        call: () => Effect.die("the caller's Kernel"),
        subscribe: () => Effect.die("the caller's Kernel") as never,
        catalog: Effect.succeed([]),
      }),
    ),
  );

const services = Effect.gen(function* () {
  const has = <I, S>(tag: Context.Key<I, S>) =>
    Effect.map(Effect.serviceOption(tag), Option.isSome);
  return {
    dir: yield* PluginData.dir,
    hooks: yield* has(Hooks),
    actions: yield* has(Actions),
    kernel: yield* has(KernelService),
    scope: yield* has(Scope.Scope),
  };
});

const warnings = (logs: Lines) =>
  Logger.layer([
    Logger.make<unknown, void>(({ logLevel, message }) => {
      if (logLevel === "Warn") logs.push(String(Array.isArray(message) ? message[0] : message));
    }),
  ]);

describe("a setup", () => {
  it.effect(
    "gets the settings and the data directory the host handed over, PluginData, Hooks and its own Scope, and no Kernel or Actions, even when the caller provides them, and so does a started handler, without a Scope",
    () =>
      Effect.gen(function* () {
        const seen: Array<unknown> = [];
        const Seen = Plugin.api("test/seen", {});
        const settings = { greeting: "hello", nested: { count: 2 } };
        const definition = Plugin.define(Seen, {
          requires: [KernelApi],
          settings: Schema.Struct({
            greeting: Schema.String,
            nested: Schema.Struct({ count: Schema.Finite }),
          }),
          setup: (given) =>
            Effect.gen(function* () {
              seen.push({ setup: yield* services, settings: given });
              yield* Hooks.on(KernelApi.hooks.started, () =>
                Effect.flatMap(services, (started) => Effect.sync(() => seen.push({ started }))),
              );
            }),
        });
        const statuses = yield* callerServices(
          statusesOf([entry(definition, { settings, dataDir: "/home/data/@acme/seen" })]),
        );
        expect(statuses).toStrictEqual([[Seen.name, on]]);
        const own = { dir: "/home/data/@acme/seen", hooks: true, actions: false, kernel: false };
        expect(seen).toStrictEqual([
          { setup: { ...own, scope: true }, settings },
          { started: { ...own, scope: false } },
        ]);
        expect((seen[0] as { readonly settings: unknown }).settings).toBe(settings);
      }),
  );

  it.effect(
    "runs, with its finalizers and started handlers, without the caller's services, but on the caller's clock and loggers",
    () =>
      Effect.gen(function* () {
        const seen: Array<readonly [string, boolean]> = [];
        const logs: Lines = [];
        const clocks: Array<boolean> = [];
        const clock = yield* Clock.Clock;
        const secret = (where: string) =>
          Effect.flatMap(Effect.serviceOption(Secret), (found) =>
            Effect.sync(() => seen.push([where, Option.isSome(found)])),
          );
        const definition = Plugin.define(A, {
          setup: () =>
            Effect.gen(function* () {
              yield* secret("setup");
              clocks.push((yield* Clock.Clock) === clock);
              yield* Effect.log("logged in setup");
              yield* Effect.addFinalizer(() => secret("finalizer"));
              yield* Scope.addFinalizer(yield* Scope.Scope, secret("scope finalizer"));
              yield* Hooks.on(KernelApi.hooks.started, () =>
                Effect.andThen(secret("started"), Effect.log("logged in started")),
              );
            }),
        });
        const statuses = yield* statusesOf([entry(definition)]).pipe(
          Effect.provideService(Secret, "caller-secret"),
          Effect.provide(
            Logger.layer([
              Logger.make<unknown, void>(({ message }) => {
                logs.push(String(Array.isArray(message) ? message[0] : message));
              }),
            ]),
          ),
        );
        expect(statuses).toStrictEqual([[A.name, on]]);
        expect(seen).toStrictEqual([
          ["setup", false],
          ["started", false],
          ["scope finalizer", false],
          ["finalizer", false],
        ]);
        expect(clocks).toStrictEqual([true]);
        expect(logs).toStrictEqual(["logged in setup", "logged in started"]);
      }),
  );

  it.effect(
    "that fails turns its plugin off and closes its scope at once, drops its hook handlers, then the plugins that require it are off and the rest set up",
    () =>
      Effect.gen(function* () {
        const lines: Lines = [];
        const failing = Plugin.define(B, {
          setup: traced(lines, B.name, {
            started: {},
            setup: Effect.fail("the config server is unreachable"),
          }),
        });
        const statuses = yield* statusesOf([
          entry(Plugin.define(A, { setup: traced(lines, A.name) })),
          entry(failing),
          entry(requiring(Plugin.define(C, { setup: traced(lines, C.name) }), failing)),
          entry(Plugin.define(D, { setup: traced(lines, D.name) })),
        ]);
        expect(statuses).toStrictEqual([
          [A.name, on],
          [B.name, off({ _tag: "SetupFailed", message: "the config server is unreachable" })],
          [C.name, off({ _tag: "Requires", plugins: [PluginName.make("test/b")] })],
          [D.name, on],
        ]);
        expect(lines).toStrictEqual([
          "setup test/a",
          "setup test/b",
          "close test/b",
          "setup test/d",
          "close test/d",
          "close test/a",
        ]);
      }),
  );

  it.effect("that runs past 1 minute is interrupted", () => {
    const release = Deferred.makeUnsafe<void>();
    return Effect.gen(function* () {
      const lines: Lines = [];
      const waiting = Plugin.define(A, {
        setup: traced(lines, A.name, {
          setup: Deferred.await(release).pipe(
            Effect.onInterrupt(() => Effect.sync(() => lines.push("setup test/a interrupted"))),
          ),
        }),
      });
      const fiber = yield* Effect.forkChild(statusesOf([entry(waiting)]));
      yield* settle;
      yield* TestClock.adjust("1 minute");
      yield* settle;
      expect(lines).toStrictEqual(["setup test/a", "setup test/a interrupted", "close test/a"]);
      expect(fiber.pollUnsafe()?._tag).toBe("Success");
    }).pipe(Effect.ensuring(Deferred.succeed(release, undefined)));
  });

  it.effect(
    "that runs past 1 minute turns its plugin off and closes its scope, then boot goes on, and shutdown waits for the setup to end",
    () => {
      const release = Deferred.makeUnsafe<void>();
      return Effect.gen(function* () {
        const lines: Lines = [];
        const logs: Lines = [];
        const statuses: Array<ReturnType<typeof statusesIn>> = [];
        const reached = yield* Deferred.make<void>();
        const stuck = Plugin.define(A, {
          setup: traced(lines, A.name, {
            setup: Effect.uninterruptible(
              Deferred.succeed(reached, undefined).pipe(
                Effect.andThen(Deferred.await(release)),
                Effect.andThen(Effect.sync(() => lines.push("setup test/a returned"))),
                Effect.andThen(Effect.fail("too late")),
              ),
            ),
          }),
        });
        const fiber = yield* Effect.forkChild(
          Effect.scoped(
            Effect.flatMap(
              booted([
                entry(stuck),
                entry(requiring(Plugin.define(B, { setup: traced(lines, B.name) }), stuck)),
                entry(Plugin.define(C, { setup: traced(lines, C.name) })),
              ]),
              (context) =>
                Effect.sync(() => {
                  statuses.push(statusesIn(context));
                  lines.push("booted");
                }),
            ),
          ).pipe(
            Effect.andThen(Effect.sync(() => lines.push("shut down"))),
            Effect.provide(warnings(logs)),
          ),
        );
        yield* Deferred.await(reached);
        yield* TestClock.adjust("59 seconds");
        yield* settle;
        expect(lines).toStrictEqual(["setup test/a"]);
        yield* TestClock.adjust("1 second");
        yield* settle;
        expect(lines).toStrictEqual([
          "setup test/a",
          "close test/a",
          "setup test/c",
          "booted",
          "close test/c",
        ]);
        expect(statuses).toStrictEqual([
          [
            [A.name, off({ _tag: "SetupTimedOut", after: Duration.minutes(1) })],
            [B.name, off({ _tag: "Requires", plugins: [A.name] })],
            [C.name, on],
          ],
        ]);
        expect(fiber.pollUnsafe()).toBeUndefined();
        yield* Deferred.succeed(release, undefined);
        yield* Fiber.join(fiber);
        expect(lines.slice(-2)).toStrictEqual(["setup test/a returned", "shut down"]);
        expect(logs).toStrictEqual([
          "test/a is off: its setup ran longer than 1m",
          "test/b is off: it requires test/a, which is not on",
          "the setup of test/a failed after its deadline",
        ]);
      }).pipe(Effect.ensuring(Deferred.succeed(release, undefined)));
    },
  );

  it.effect(
    "that fails, or whose started handler or finalizer fails, with an error that cannot be printed is handled like any other failure",
    () =>
      Effect.gen(function* () {
        const lines: Lines = [];
        const logs: Lines = [];
        const unprintable = () =>
          Object.defineProperty(new Error(), "message", {
            get: () => {
              throw new Error("no message");
            },
          });
        const formatting = Logger.layer([
          Logger.make<unknown, void>(({ logLevel, message, cause }) => {
            if (logLevel !== "Warn") return;
            const errors = Cause.prettyErrors(cause).map((error) => error.message);
            logs.push(
              [String(Array.isArray(message) ? message[0] : message), ...errors].join(": "),
            );
          }),
        ]);
        const statuses = yield* Effect.scoped(
          Effect.map(
            booted([
              entry(Plugin.define(A, { setup: () => Effect.die(unprintable()) })),
              entry(
                Plugin.define(B, {
                  setup: () =>
                    Effect.andThen(
                      traced(lines, B.name)(),
                      Hooks.on(KernelApi.hooks.started, () => Effect.die(unprintable())),
                    ),
                }),
              ),
              entry(
                Plugin.define(C, {
                  setup: () =>
                    Effect.andThen(
                      traced(lines, C.name, { started: {} })(),
                      Effect.addFinalizer(() => Effect.die(unprintable())),
                    ),
                }),
              ),
            ]),
            statusesIn,
          ),
        ).pipe(Effect.provide(formatting));
        expect(statuses).toStrictEqual([
          [A.name, off({ _tag: "SetupFailed", message: "<unprintable value>" })],
          [B.name, on],
          [C.name, on],
        ]);
        expect(lines).toStrictEqual([
          "setup test/b",
          "setup test/c",
          "started test/c",
          "close test/c",
          "close test/b",
        ]);
        expect(logs).toStrictEqual([
          "test/a is off: its setup failed: <unprintable value>",
          "the pico/kernel/started handler of test/b failed; the hook goes on without it: <unprintable value>",
          "the cleanup of test/c failed: <unprintable value>",
        ]);
      }),
  );
});

describe("the handlers a setup returns", () => {
  const Todo = Plugin.api("test/todo", {
    actions: {
      add: Action.command({
        description: "Add a todo.",
        input: Schema.Struct({ text: Schema.String }),
        output: Schema.Struct({}),
      }),
      list: Action.query({ description: "List the todos.", output: Schema.Array(Schema.String) }),
    },
  });
  const add = { run: () => Effect.succeed({}) };
  const list = { run: () => Effect.succeed([]), timeout: () => Duration.seconds(1) };

  it.effect("go into the action table under each action's name", () =>
    Effect.gen(function* () {
      const table = yield* Effect.scoped(
        Effect.map(
          booted([entry(Plugin.define(Todo, { setup: () => Effect.succeed({ add, list }) }))]),
          (context) => Context.get(context, Kernel.ActionTable),
        ),
      );
      expect([...table.keys()]).toStrictEqual(["test/todo/add", "test/todo/list"]);
      expect(table.get(Todo.actions.add.name)?.action).toBe(Todo.actions.add);
      expect(table.get(Todo.actions.add.name)?.handler.run).toBe(add.run);
      expect(table.get(Todo.actions.list.name)?.handler.timeout).toBe(list.timeout);
    }),
  );

  it.effect(
    "are each read once, with their fields, and the table holds what was read, inherited handlers and fields included",
    () =>
      Effect.gen(function* () {
        const reads: Lines = [];
        const first = () => Effect.succeed({});
        const second = () => Effect.succeed({});
        const changing = <A>(name: string, values: ReadonlyArray<A>) => {
          let index = 0;
          return () => {
            reads.push(name);
            return values[Math.min(index++, values.length - 1)];
          };
        };
        const addRun = changing("add.run", [first, second]);
        const addHandler = changing("add", [
          {
            get run() {
              return addRun();
            },
          },
          { run: second, render: () => "added" },
        ]);
        const result = Object.create(
          {
            list: Object.create({ run: list.run, timeout: list.timeout }),
          },
          { add: { get: addHandler, enumerable: true } },
        );
        const table = yield* Effect.scoped(
          Effect.map(
            booted([entry(Plugin.define(Todo, { setup: () => Effect.succeed(result) }))]),
            (context) => ({
              statuses: statusesIn(context),
              table: Context.get(context, Kernel.ActionTable),
            }),
          ),
        );
        expect(table.statuses).toStrictEqual([[Todo.name, on]]);
        expect(reads).toStrictEqual(["add", "add.run"]);
        expect(table.table.get(Todo.actions.add.name)?.handler.run).toBe(first);
        expect(table.table.get(Todo.actions.list.name)?.handler.run).toBe(list.run);
        expect(table.table.get(Todo.actions.list.name)?.handler.timeout).toBe(list.timeout);
      }),
  );

  it.effect(
    "turn the plugin off when they do not match its actions, such as a field other than run and timeout hidden behind a declared type",
    () =>
      Effect.gen(function* () {
        const lines: Lines = [];
        const withRender = { run: () => Effect.succeed({}), render: () => "added" };
        const hidden: { readonly run: () => Effect.Effect<{}> } = withRender;
        const returning = (handlers: unknown) =>
          Plugin.define(Todo, {
            setup: () =>
              Effect.andThen(traced(lines, Todo.name)(), Effect.succeed(handlers as never)),
          });
        const reasons = yield* Effect.forEach(
          [
            { add: hidden, list },
            { add, list: { run: "list" } },
            { add, list: { ...list, timeout: 5 } },
            { add },
            { add, list, remove: add },
            "add and list",
            { add: Object.defineProperty({ ...add }, "render", { value: () => "added" }), list },
            { add: { ...add, [Symbol.for("render")]: () => "added" }, list },
            Object.defineProperty({ add, list }, "remove", { value: add }),
            { add, list, [Symbol.for("remove")]: add },
            {
              add: {
                get run() {
                  throw new Error("bad getter");
                },
              },
              list,
            },
            new Proxy(
              { add, list },
              {
                ownKeys: () => {
                  throw new Error("no keys");
                },
              },
            ),
            {
              add: {
                get run() {
                  throw Object.create(null);
                },
              },
              list,
            },
            {
              add: new Proxy(add, {
                has: () => {
                  throw Object.defineProperty(new Error(), "message", {
                    get: () => {
                      throw new Error("no message");
                    },
                  });
                },
              }),
              list,
            },
          ],
          (handlers) =>
            Effect.scoped(
              Effect.map(booted([entry(returning(handlers))]), (context) => ({
                statuses: statusesIn(context),
                actions: [...Context.get(context, Kernel.ActionTable).keys()],
              })),
            ),
        );
        const failedWith = (message: string) => ({
          statuses: [[Todo.name, off({ _tag: "SetupFailed", message })]],
          actions: [],
        });
        const failed = (message: string) =>
          failedWith(`the handlers it returned do not match its actions: ${message}`);
        const unreadable = (message: string) =>
          failedWith(`the handlers it returned could not be read: ${message}`);
        expect(reasons).toStrictEqual([
          failed('Expected no excess property\n  at ["add"]["render"]'),
          failed('Expected a function\n  at ["list"]["run"]'),
          failed('Expected a function\n  at ["list"]["timeout"]'),
          failed('Missing key\n  at ["list"]'),
          failed('Expected no excess property\n  at ["remove"]'),
          failed("Expected object"),
          failed('Expected no excess property\n  at ["add"]["render"]'),
          failed('Expected no excess property\n  at ["add"][Symbol(render)]'),
          failed('Expected no excess property\n  at ["remove"]'),
          failed("Expected no excess property\n  at [Symbol(remove)]"),
          unreadable("bad getter"),
          unreadable("no keys"),
          unreadable("<unprintable value>"),
          unreadable("<unprintable value>"),
        ]);
        expect(lines.filter((line) => line === "close test/todo")).toHaveLength(14);
        expect(
          yield* statusesOf([
            entry(
              Plugin.define(A, { setup: () => Effect.succeed({ add: "not an action" } as never) }),
            ),
          ]),
        ).toStrictEqual([[A.name, on]]);
      }),
  );
});
