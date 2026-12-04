import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Core from "@pico/core";
import {
  Actions,
  type ContextHook,
  type HandlerOptions,
  Hooks,
  Plugin,
  PluginId,
  type Rule,
} from "@pico/plugin-api";
import { Echo, echo, recording } from "../test/plugins.ts";
import { probe } from "../test/probe.ts";

const A = Plugin.api("test/a", {});
const B = Plugin.api("test/b", {});
const C = Plugin.api("test/c", {});
const D = Plugin.api("test/d", {});

const any: Rule = { _tag: "Exists", target: "/action" };
const echoes: Rule = { _tag: "Eq", target: "/action", is: "echo_echo" };
const unchanged: ContextHook = { init: Effect.succeed, entry: Effect.succeed };
const at = (id: string) => [PluginId.make(id)];

type Log = Ref.Ref<ReadonlyArray<string>>;

const hooked = (
  api: typeof A | typeof B | typeof C | typeof D,
  log: Log,
  handlers: ReadonlyArray<readonly [tag: string, rule: Rule, options: HandlerOptions]>,
  fails = false,
) =>
  Plugin.define(api, {
    setup: () =>
      Effect.gen(function* () {
        for (const [tag, rule, options] of handlers) {
          yield* Hooks.context(unchanged, options);
          yield* Hooks.actionCall.on(rule, recording(log, tag), options);
        }
        if (fails) return yield* Effect.fail("the d fixture fails after it registers");
      }),
  });

describe("Core.HookOrders", () => {
  it.effect(
    "lists each core hook's handlers in the order core runs them, without those of a plugin that is off",
    () =>
      Effect.gen(function* () {
        const log = yield* Ref.make<ReadonlyArray<string>>([]);
        const plugins = [
          echo,
          hooked(A, log, [
            ["a-last", any, { after: "*" }],
            ["a-first", echoes, { before: "*" }],
          ]),
          hooked(B, log, [
            ["b1", any, {}],
            ["b2", echoes, {}],
          ]),
          hooked(C, log, [["c", any, { before: at("test/b") }]]),
          hooked(D, log, [["d", any, { before: "*" }]], true),
        ];
        const orders = yield* Effect.scoped(
          Effect.gen(function* () {
            const context = yield* Layer.build(probe({ plugins, requires: [Echo] }));
            yield* Actions.call(Echo.actions.echo, { text: "Hi" }).pipe(Effect.provide(context));
            return Context.get(context, Core.HookOrders);
          }),
        );
        expect(yield* Ref.get(log)).toStrictEqual(["a-first", "c", "b1", "b2", "a-last"]);
        expect(orders).toStrictEqual({
          context: ["test/a", "test/c", "test/b", "test/b", "test/a"],
          actionCall: [
            { plugin: "test/a", rule: echoes },
            { plugin: "test/c", rule: any },
            { plugin: "test/b", rule: any },
            { plugin: "test/b", rule: echoes },
            { plugin: "test/a", rule: any },
          ],
        });
      }),
  );
});
