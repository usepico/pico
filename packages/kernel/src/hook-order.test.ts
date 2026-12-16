import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import * as Kernel from "@usepico/kernel";
import { Action, Hook, Hooks, KernelApi, Plugin, PluginName } from "@usepico/kernel-api";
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
        onFailure: "skip",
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
    "turns off only the plugins whose own constraints form a cycle, so a plugin only named in it stays on and its handlers run",
    () =>
      Effect.gen(function* () {
        const lines: Lines = [];
        const X = Plugin.api("test/x", {});
        const Y = Plugin.api("test/y", {});
        const y = Plugin.define(Y, {
          setup: () =>
            Effect.andThen(
              started(lines, Y)(),
              Hooks.on(KernelApi.hooks.started, () =>
                Effect.sync(() => lines.push("started test/y again")),
              ),
            ),
        });
        const statuses = yield* statusesOf(
          [
            entry(
              Plugin.define(X, {
                setup: started(lines, X, { before: [Y.name], after: [Y.name] }),
              }),
            ),
            entry(y),
          ],
          lines,
        );
        expect(statuses).toStrictEqual([
          [
            X.name,
            off({
              _tag: "HookOrder",
              hook: "pico/kernel/started",
              conflict: "cycle",
              plugins: at("test/y"),
            }),
          ],
          [Y.name, on],
        ]);
        expect(lines.filter((line) => !line.startsWith("setup"))).toStrictEqual([
          "step SetUp test/x",
          "step SetUp test/y",
          "step Stop test/x",
          "close test/x",
          "step Started",
          "started test/y",
          "started test/y again",
          "close test/y",
        ]);
      }),
  );

  it.effect(
    'turns off the plugins whose own constraint before: "*" or after: "*" contradicts, and the plugins that require them, keeping for each plugin the first conflict it is in, while a plugin only named stays on',
    () =>
      Effect.gen(function* () {
        const lines: Lines = [];
        const G = Plugin.api("test/g", {});
        const H = Plugin.api("test/h", {});
        const J = Plugin.api("test/j", {});
        const L = Plugin.api("test/l", {});
        const M = Plugin.api("test/m", {});
        const N = Plugin.api("test/n", {});
        const P = Plugin.api("test/p", {});
        const Q = Plugin.api("test/q", {});
        const R = Plugin.api("test/r", {});
        const S = Plugin.api("test/s", {});
        const T = Plugin.api("test/t", {});
        const U = Plugin.api("test/u", {});
        const V = Plugin.api("test/v", {});
        const W = Plugin.api("test/w", {});
        const t = Plugin.define(T, {
          setup: () =>
            Effect.andThen(
              started(lines, T, { before: "*", after: "*" })(),
              Hooks.on(KernelApi.hooks.started, Effect.succeed, {
                before: at("test/u"),
              }),
            ),
        });
        const statuses = yield* statusesOf(
          [
            entry(
              Plugin.define(G, {
                setup: started(lines, G, { after: "*", before: [H.name] }),
              }),
            ),
            entry(
              Plugin.define(H, {
                setup: started(lines, H, { after: [G.name] }),
              }),
            ),
            entry(Plugin.define(J, { setup: started(lines, J, { after: "*" }) })),
            entry(Plugin.define(L, { setup: started(lines, L, { after: [J.name] }) })),
            entry(
              Plugin.define(M, { setup: started(lines, M, { after: [J.name], before: [N.name] }) }),
            ),
            entry(Plugin.define(N, { setup: started(lines, N, { before: [M.name] }) })),
            entry(
              Plugin.define(P, {
                setup: started(lines, P, {
                  after: "*",
                  before: [Q.name, S.name],
                }),
              }),
            ),
            entry(Plugin.define(Q, { setup: started(lines, Q) })),
            entry(requiring(Plugin.define(R, { setup: started(lines, R) }), P)),
            entry(Plugin.define(S, { setup: started(lines, S) })),
            entry(t),
            entry(
              Plugin.define(U, {
                setup: started(lines, U, { before: at("test/t") }),
              }),
            ),
            entry(Plugin.define(V, { setup: started(lines, V) })),
            entry(
              Plugin.define(W, {
                setup: started(lines, W, { before: "*", after: [V.name] }),
              }),
            ),
          ],
          lines,
        );
        const wildcard = (...plugins: ReadonlyArray<string>) =>
          off({
            _tag: "HookOrder",
            hook: "pico/kernel/started",
            conflict: "wildcard",
            plugins: plugins.map((plugin) => PluginName.make(plugin)),
          });
        expect(statuses).toStrictEqual([
          [G.name, wildcard("test/h")],
          [H.name, wildcard("test/g")],
          [J.name, on],
          [L.name, wildcard("test/j")],
          [M.name, wildcard("test/j")],
          [
            N.name,
            off({
              _tag: "HookOrder",
              hook: "pico/kernel/started",
              conflict: "cycle",
              plugins: at("test/m"),
            }),
          ],
          [P.name, wildcard("test/q")],
          [Q.name, on],
          [R.name, off({ _tag: "Requires", plugins: at("test/p") })],
          [S.name, on],
          [T.name, wildcard()],
          [U.name, wildcard("test/t")],
          [V.name, on],
          [W.name, wildcard("test/v")],
        ]);
        expect(lines.filter((line) => !line.startsWith("setup"))).toStrictEqual([
          "step SetUp test/g",
          "step SetUp test/h",
          "step SetUp test/j",
          "step SetUp test/l",
          "step SetUp test/m",
          "step SetUp test/n",
          "step SetUp test/p",
          "step SetUp test/q",
          "step SetUp test/r",
          "step SetUp test/s",
          "step SetUp test/t",
          "step SetUp test/u",
          "step SetUp test/v",
          "step SetUp test/w",
          "step Stop test/w",
          "close test/w",
          "step Stop test/u",
          "close test/u",
          "step Stop test/t",
          "close test/t",
          "step Stop test/r",
          "close test/r",
          "step Stop test/p",
          "close test/p",
          "step Stop test/n",
          "close test/n",
          "step Stop test/m",
          "close test/m",
          "step Stop test/l",
          "close test/l",
          "step Stop test/h",
          "close test/h",
          "step Stop test/g",
          "close test/g",
          "step Started",
          "started test/q",
          "started test/s",
          "started test/v",
          "started test/j",
          "close test/v",
          "close test/s",
          "close test/q",
          "close test/j",
        ]);
      }),
  );

  it.effect(
    "gives a plugin it stops 1 second to close, then goes on, and shutdown waits for it",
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
        yield* TestClock.adjust("999 millis");
        expect(lines).toStrictEqual(["setup test/a", "setup test/b"]);
        yield* TestClock.adjust("1 milli");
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
          "the cleanup of test/b still runs after 1s; the boot goes on without waiting for it",
        );
      }).pipe(Effect.ensuring(Deferred.succeed(release, undefined)));
    },
  );
});
