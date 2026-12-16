import { describe, expect, it } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";
import * as References from "effect/References";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as TestClock from "effect/testing/TestClock";
import * as Kernel from "@usepico/kernel";
import {
  Action,
  ActionFailed,
  Actions,
  type Call,
  CallId,
  Hooks,
  Kernel as KernelService,
  KernelApi,
  Paths,
  Plugin,
  PluginName,
} from "@usepico/kernel-api";
import { booted, off, on, settle, statusesIn, statusesOf } from "../test/boot.ts";
import { notes, NotesApi } from "../test/notes.ts";
import { entry, type Lines, requiring, traced } from "../test/plugins.ts";
import { warnings } from "../test/warnings.ts";

const A = Plugin.api("test/a", {});
const B = Plugin.api("test/b", {});
const C = Plugin.api("test/c", {});
const D = Plugin.api("test/d", {});
const E = Plugin.api("test/e", {});
const F = Plugin.api("test/f", {});
const Missing = Plugin.api("test/missing", {});
class Secret extends Context.Service<Secret, string>()("test/Secret") {}

const callerServices = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.provideService(
      Paths,
      Paths.of({ data: "/caller/data", user: "/caller/user", homedir: "/caller/home" }),
    ),
    Effect.provideService(
      Hooks,
      Hooks.of({
        run: () => Effect.die("the caller's Hooks"),
        on: () => Effect.void,
      }),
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
    paths: [yield* Paths.data, yield* Paths.user, yield* Paths.homedir],
    hooks: yield* has(Hooks),
    actions: yield* has(Actions),
    kernel: yield* has(KernelService),
    scope: yield* has(Scope.Scope),
  };
});

describe("a setup", () => {
  it.effect(
    "gets the settings and the paths the host handed over, Paths, Hooks and its own Scope, and no Kernel or Actions, even when the caller provides them, while a started handler gets Actions and, with KernelApi required, Kernel, without a Scope",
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
              yield* Hooks.on(
                KernelApi.hooks.started,
                () =>
                  Effect.flatMap(services, (started) => Effect.sync(() => seen.push({ started }))),
                { stage: "extend" },
              );
            }),
        });
        const statuses = yield* callerServices(
          statusesOf([
            entry(definition, {
              settings,
              paths: { data: "/home/data/@acme/seen", user: "/home/user", homedir: "/users/ada" },
            }),
          ]),
        );
        expect(statuses).toStrictEqual([[Seen.name, on]]);
        const own = {
          paths: ["/home/data/@acme/seen", "/home/user", "/users/ada"],
          hooks: true,
          actions: false,
          kernel: false,
        };
        expect(seen).toStrictEqual([
          { setup: { ...own, scope: true }, settings },
          { started: { ...own, actions: true, kernel: true, scope: false } },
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
              yield* Hooks.on(
                KernelApi.hooks.started,
                () => Effect.andThen(secret("started"), Effect.log("logged in started")),
                { stage: "extend" },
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
        expect(logs).toStrictEqual([
          "logged in setup",
          "test/a set up in 0 ms",
          "logged in started",
        ]);
      }),
  );

  it.effect(
    "that fails turns its plugin off and closes its scope at once, drops its hook handlers, then the plugins that require it are off and the rest set up",
    () =>
      Effect.gen(function* () {
        const lines: Lines = [];
        const failing = Plugin.define(B, {
          setup: traced(lines, B.name, {
            started: { stage: "extend" },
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
          [
            B.name,
            off({
              _tag: "SetupFailed",
              message: "the config server is unreachable",
            }),
          ],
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

  it.effect(
    "that takes 1.5 seconds turns its plugin off and the plugins that require it, directly or not, while a setup of 0.5 seconds stays on",
    () =>
      Effect.gen(function* () {
        const lines: Lines = [];
        const taking = (name: string, duration: Duration.Input) =>
          traced(lines, name, { setup: Effect.sleep(duration) });
        const fiber = yield* Effect.forkChild(
          statusesOf([
            entry(Plugin.define(A, { setup: taking(A.name, "1500 millis") })),
            entry(requiring(Plugin.define(B, { setup: traced(lines, B.name) }), A)),
            entry(Plugin.define(C, { setup: taking(C.name, "500 millis") })),
            entry(requiring(Plugin.define(D, { setup: traced(lines, D.name) }), B)),
          ]),
        );
        yield* settle;
        yield* TestClock.adjust("1 second");
        yield* settle;
        yield* TestClock.adjust("500 millis");
        yield* settle;
        expect(fiber.pollUnsafe()?._tag).toBe("Success");
        expect(yield* Fiber.join(fiber)).toStrictEqual([
          [A.name, off({ _tag: "SetupTimedOut", after: Duration.seconds(1) })],
          [B.name, off({ _tag: "Requires", plugins: [A.name] })],
          [C.name, on],
          [D.name, off({ _tag: "Requires", plugins: [B.name] })],
        ]);
        expect(lines).toStrictEqual([
          "setup test/a",
          "close test/a",
          "setup test/c",
          "close test/c",
        ]);
      }),
  );

  it.effect(
    "that ends, on or failed, logs once at Info how long it took, naming its plugin; a setup past its deadline or a plugin turned off before its setup logs no time",
    () =>
      Effect.gen(function* () {
        const logs: Array<readonly [string, string, unknown]> = [];
        const capture = Logger.layer([
          Logger.make<unknown, void>(({ logLevel, message, fiber }) => {
            if (logLevel !== "Warn")
              logs.push([
                logLevel,
                String(Array.isArray(message) ? message[0] : message),
                fiber.getRef(References.CurrentLogAnnotations)["plugin"],
              ]);
          }),
        ]);
        const fiber = yield* Effect.forkChild(
          statusesOf([
            entry(Plugin.define(A, { setup: () => Effect.sleep("300 millis") })),
            entry(Plugin.define(B, { setup: () => Effect.fail("broken") })),
            entry(Plugin.define(C, { setup: () => Effect.sleep("1500 millis") })),
            entry(requiring(Plugin.define(D, { setup: () => Effect.void }), C)),
            entry(requiring(Plugin.define(E, { setup: () => Effect.void }), Missing)),
            entry(Plugin.define(F, { setup: () => Effect.void })),
            entry(Plugin.define(F, { setup: () => Effect.void })),
          ]).pipe(Effect.provide(capture)),
        );
        yield* settle;
        yield* TestClock.adjust("300 millis");
        yield* settle;
        yield* TestClock.adjust("1 second");
        yield* settle;
        expect(yield* Fiber.join(fiber)).toStrictEqual([
          [A.name, on],
          [B.name, off({ _tag: "SetupFailed", message: "broken" })],
          [C.name, off({ _tag: "SetupTimedOut", after: Duration.seconds(1) })],
          [D.name, off({ _tag: "Requires", plugins: [C.name] })],
          [E.name, off({ _tag: "Requires", plugins: [Missing.name] })],
          [F.name, off({ _tag: "DuplicateName", name: F.name })],
          [F.name, off({ _tag: "DuplicateName", name: F.name })],
        ]);
        expect(logs).toStrictEqual([
          ["Info", "test/a set up in 300 ms", A.name],
          ["Info", "test/b set up in 0 ms", B.name],
        ]);
      }),
  );

  it.effect("that runs past 1 second is interrupted", () => {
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
      yield* TestClock.adjust("1 second");
      yield* settle;
      expect(lines).toStrictEqual(["setup test/a", "setup test/a interrupted", "close test/a"]);
      expect(fiber.pollUnsafe()?._tag).toBe("Success");
    }).pipe(Effect.ensuring(Deferred.succeed(release, undefined)));
  });

  it.effect(
    "that runs past 1 second turns its plugin off and closes its scope, then boot goes on, and shutdown waits for the setup to end",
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
        yield* TestClock.adjust("999 millis");
        yield* settle;
        expect(lines).toStrictEqual(["setup test/a"]);
        yield* TestClock.adjust("1 milli");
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
            [A.name, off({ _tag: "SetupTimedOut", after: Duration.seconds(1) })],
            [B.name, off({ _tag: "Requires", plugins: [A.name] })],
            [C.name, on],
          ],
        ]);
        expect(fiber.pollUnsafe()).toBeUndefined();
        yield* Deferred.succeed(release, undefined);
        yield* Fiber.join(fiber);
        expect(lines.slice(-2)).toStrictEqual(["setup test/a returned", "shut down"]);
        expect(logs).toStrictEqual([
          "test/a is off: its setup ran longer than 1s",
          "test/b is off: it requires test/a, which is not on",
          "the setup of test/a failed after its deadline",
        ]);
      }).pipe(Effect.ensuring(Deferred.succeed(release, undefined)));
    },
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
      list: Action.query({
        description: "List the todos.",
        output: Schema.Array(Schema.String),
      }),
    },
  });
  const add = { run: () => Effect.succeed({}) };
  const list = {
    run: () => Effect.succeed([]),
    timeout: () => Duration.seconds(1),
  };

  it.effect("go into the action table under each action's name", () =>
    Effect.gen(function* () {
      const table = yield* Effect.scoped(
        Effect.map(
          booted([
            entry(
              Plugin.define(Todo, {
                setup: () => Effect.succeed({ add, list }),
              }),
            ),
          ]),
          (context) => Context.get(context, Kernel.ActionTable),
        ),
      );
      expect([...table.keys()]).toStrictEqual(["test/todo/add", "test/todo/list"]);
      expect(table.get(Todo.actions.add.name)?.action).toBe(Todo.actions.add);
      expect(table.get(Todo.actions.add.name)?.handler.run).toBe(add.run);
      expect(table.get(Todo.actions.list.name)?.handler.timeout).toBe(list.timeout);
    }),
  );
});

describe("a setup that forks its slow work into its scope", () => {
  const call: Call = {
    id: CallId.make("c1"),
    action: NotesApi.actions.list.name,
    by: PluginName.make("test/caller"),
    chain: [],
  };
  const list = (context: Context.Context<Kernel.ActionTable>) => {
    const registered = Context.get(context, Kernel.ActionTable).get(NotesApi.actions.list.name);
    return registered === undefined
      ? Effect.die("acme/notes/list is not in the action table")
      : (registered.handler.run({}, call) as Effect.Effect<unknown, unknown>);
  };
  const listing = (
    migrate: Effect.Effect<{ readonly notes: ReadonlyArray<string> }, ActionFailed>,
  ) =>
    Effect.gen(function* () {
      const context = yield* booted([entry(notes(migrate))]);
      expect(statusesIn(context)).toStrictEqual([[NotesApi.name, on]]);
      const fiber = yield* Effect.forkChild(Effect.exit(list(context)));
      yield* TestClock.adjust("4999 millis");
      yield* settle;
      expect(fiber.pollUnsafe()).toBeUndefined();
      yield* TestClock.adjust("1 milli");
      return yield* Fiber.join(fiber);
    });

  it.effect("keeps its plugin on, and a handler called before the work ends waits for it", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const exit = yield* listing(Effect.as(Effect.sleep("5 seconds"), { notes: ["buy milk"] }));
        expect(exit).toStrictEqual(Exit.succeed(["buy milk"]));
      }),
    ),
  );

  it.effect("keeps its plugin on when the work fails, and the handler fails with it", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const failure = ActionFailed.failed("the old notes are unreadable");
        const exit = yield* listing(
          Effect.andThen(Effect.sleep("5 seconds"), Effect.fail(failure)),
        );
        expect(Exit.isFailure(exit) && Cause.squash(exit.cause)).toBe(failure);
      }),
    ),
  );
});
