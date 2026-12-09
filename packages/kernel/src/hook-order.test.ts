import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import * as Kernel from "@pico/kernel";
import { Action, Hook, Hooks, KernelApi, Plugin, PluginName } from "@pico/kernel-api";
import { booted, off, on, settle, statusesIn, statusesOf } from "../test/boot.ts";
import { at, entry, type Lines, requiring, started } from "../test/plugins.ts";
import { warnings } from "../test/warnings.ts";

const A = Plugin.api("test/a", {});
const B = Plugin.api("test/b", {});
const D = Plugin.api("test/d", {});
const E = Plugin.api("test/e", {});

describe("hook order", () => {
  const Todo = Plugin.api("test/todo", {
    actions: {
      add: Action.command({ description: "Add a todo.", output: Schema.Struct({}) }),
    },
    hooks: {
      "before-add": Hook.define({
        description: "Runs before a todo is added.",
        value: Schema.String,
      }),
    },
  });

  it.effect(
    "turns off after every setup every plugin whose handlers order each other in a cycle on any hook, and the plugins that require them, stops them in reverse setup order and drops their actions and handlers",
    () =>
      Effect.gen(function* () {
        const lines: Lines = [];
        const todo = Plugin.define(Todo, {
          setup: () =>
            Effect.as(started(lines, Todo, { before: at("test/a") })(), {
              add: { run: () => Effect.succeed({}) },
            }),
        });
        const K = Plugin.api("test/k", {});
        const k = Plugin.define(K, {
          setup: () =>
            Effect.andThen(
              started(lines, K)(),
              Hooks.on(KernelApi.hooks.started, Effect.succeed, { before: at("test/k") }),
            ),
        });
        const F = Plugin.api("test/f", {});
        const result = yield* Effect.scoped(
          Effect.map(
            booted(
              [
                entry(Plugin.define(A, { setup: started(lines, A, { before: at("test/b") }) })),
                entry(Plugin.define(B, { setup: started(lines, B, { before: at("test/todo") }) })),
                entry(todo),
                entry(requiring(k, B)),
                entry(requiring(Plugin.define(D, { setup: started(lines, D) }), B)),
                entry(Plugin.define(E, { setup: started(lines, E, { after: at("test/a") }) })),
                entry(Plugin.define(F, { setup: started(lines, F) })),
              ],
              lines,
            ),
            (context) => ({
              statuses: statusesIn(context),
              actions: [...Context.get(context, Kernel.ActionTable).keys()],
            }),
          ),
        );
        const cycle = (...plugins: ReadonlyArray<string>) =>
          off({
            _tag: "HookOrder",
            hook: "pico/kernel/started",
            conflict: "cycle",
            plugins: plugins.map((plugin) => PluginName.make(plugin)),
          });
        expect(result).toStrictEqual({
          statuses: [
            [A.name, cycle("test/b", "test/todo")],
            [B.name, cycle("test/a", "test/todo")],
            [Todo.name, cycle("test/a", "test/b")],
            [K.name, cycle()],
            [D.name, off({ _tag: "Requires", plugins: at("test/b") })],
            [E.name, on],
            [F.name, on],
          ],
          actions: [],
        });
        expect(lines).toStrictEqual([
          "step SetUp test/a",
          "setup test/a",
          "step SetUp test/b",
          "setup test/b",
          "step SetUp test/d",
          "setup test/d",
          "step SetUp test/e",
          "setup test/e",
          "step SetUp test/f",
          "setup test/f",
          "step SetUp test/k",
          "setup test/k",
          "step SetUp test/todo",
          "setup test/todo",
          "step Stop test/todo",
          "close test/todo",
          "step Stop test/k",
          "close test/k",
          "step Stop test/d",
          "close test/d",
          "step Stop test/b",
          "close test/b",
          "step Stop test/a",
          "close test/a",
          "step Started",
          "started test/e",
          "started test/f",
          "close test/f",
          "close test/e",
        ]);
      }),
  );

  it.effect(
    'turns off every plugin in an order that before: "*" or after: "*" contradicts, and the plugins that require them, keeping for each plugin the first conflict it is in',
    () =>
      Effect.gen(function* () {
        const lines: Lines = [];
        const P = Plugin.api("test/p", {});
        const Q = Plugin.api("test/q", {});
        const R = Plugin.api("test/r", {});
        const S = Plugin.api("test/s", {});
        const T = Plugin.api("test/t", {});
        const U = Plugin.api("test/u", {});
        const V = Plugin.api("test/v", {});
        const t = Plugin.define(T, {
          setup: () =>
            Effect.andThen(
              started(lines, T, { before: "*", after: "*" })(),
              Hooks.on(KernelApi.hooks.started, Effect.succeed, { before: at("test/u") }),
            ),
        });
        const statuses = yield* statusesOf(
          [
            entry(
              Plugin.define(P, {
                setup: started(lines, P, { after: "*", before: [Q.name, S.name] }),
              }),
            ),
            entry(Plugin.define(Q, { setup: started(lines, Q) })),
            entry(requiring(Plugin.define(R, { setup: started(lines, R) }), Q)),
            entry(Plugin.define(S, { setup: started(lines, S) })),
            entry(t),
            entry(Plugin.define(U, { setup: started(lines, U, { before: at("test/t") }) })),
            entry(Plugin.define(V, { setup: started(lines, V) })),
          ],
          lines,
        );
        const conflict = (kind: "cycle" | "wildcard", ...plugins: ReadonlyArray<string>) =>
          off({
            _tag: "HookOrder",
            hook: "pico/kernel/started",
            conflict: kind,
            plugins: plugins.map((plugin) => PluginName.make(plugin)),
          });
        expect(statuses).toStrictEqual([
          [P.name, conflict("wildcard", "test/q")],
          [Q.name, conflict("wildcard", "test/p")],
          [R.name, off({ _tag: "Requires", plugins: at("test/q") })],
          [S.name, conflict("wildcard", "test/p")],
          [T.name, conflict("wildcard")],
          [U.name, conflict("wildcard", "test/t")],
          [V.name, on],
        ]);
        expect(lines.filter((line) => !line.startsWith("setup"))).toStrictEqual([
          "step SetUp test/p",
          "step SetUp test/q",
          "step SetUp test/r",
          "step SetUp test/s",
          "step SetUp test/t",
          "step SetUp test/u",
          "step SetUp test/v",
          "step Stop test/u",
          "close test/u",
          "step Stop test/t",
          "close test/t",
          "step Stop test/s",
          "close test/s",
          "step Stop test/r",
          "close test/r",
          "step Stop test/q",
          "close test/q",
          "step Stop test/p",
          "close test/p",
          "step Started",
          "started test/v",
          "close test/v",
        ]);
      }),
  );

  it.effect(
    "gives a plugin it stops 1 minute to close, then goes on, and shutdown waits for it",
    () => {
      const release = Deferred.makeUnsafe<void>();
      return Effect.gen(function* () {
        const lines: Lines = [];
        const logs: Lines = [];
        const closing = yield* Deferred.make<void>();
        const slow = Plugin.define(B, {
          setup: () =>
            Effect.andThen(
              started(lines, B, { before: "*", after: "*" })(),
              Effect.addFinalizer(() =>
                Deferred.succeed(closing, undefined).pipe(
                  Effect.andThen(Deferred.await(release)),
                  Effect.andThen(Effect.sync(() => lines.push("closed test/b"))),
                ),
              ),
            ),
        });
        const fiber = yield* Effect.forkChild(
          Effect.scoped(
            Effect.andThen(
              booted([entry(Plugin.define(A, { setup: started(lines, A) })), entry(slow)]),
              Effect.sync(() => lines.push("booted")),
            ),
          ).pipe(
            Effect.andThen(Effect.sync(() => lines.push("shut down"))),
            Effect.provide(warnings(logs)),
          ),
        );
        yield* Deferred.await(closing);
        yield* TestClock.adjust("59 seconds");
        expect(lines).toStrictEqual(["setup test/a", "setup test/b"]);
        yield* TestClock.adjust("1 second");
        yield* settle;
        expect(lines).toStrictEqual([
          "setup test/a",
          "setup test/b",
          "started test/a",
          "booted",
          "close test/a",
        ]);
        yield* Deferred.succeed(release, undefined);
        yield* Fiber.join(fiber);
        expect(lines.slice(-3)).toStrictEqual(["closed test/b", "close test/b", "shut down"]);
        expect(logs).toContain(
          "the cleanup of test/b still runs after 1m; the boot goes on without waiting for it",
        );
      }).pipe(Effect.ensuring(Deferred.succeed(release, undefined)));
    },
  );
});
