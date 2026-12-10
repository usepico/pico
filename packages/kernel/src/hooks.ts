import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as FiberSet from "effect/FiberSet";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import {
  type Call,
  type HandlerServices,
  type HookDef,
  Hooks,
  KernelApi,
  type PluginName,
} from "@pico/kernel-api";
import { issueOf } from "./failure.ts";
import type { HookRegistry, Registration } from "./hook-registry.ts";
import { runHook } from "./run-hook.ts";

export interface HookOwner {
  readonly name: PluginName;
  readonly hooks: { readonly [key: string]: HookDef<unknown> };
  readonly services: (current: Call | undefined) => Context.Context<HandlerServices>;
}

export const checkedBy = <A>(schema: Schema.Codec<A, unknown>) => {
  const type = Schema.toType(schema);
  const matches = Schema.is(type);
  const decoded = Schema.decodeUnknownResult(type);
  return (value: unknown): Effect.Effect<A, string> =>
    matches(value)
      ? Effect.succeed(value)
      : Effect.fail(Result.match(decoded(value), { onSuccess: () => "", onFailure: issueOf }));
};

const notOwn = (owner: PluginName, hook: HookDef<unknown>) =>
  new Error(
    hook.plugin === KernelApi.name
      ? `${owner} ran the hook ${hook.name}; only the kernel runs the hooks of ${KernelApi.name}`
      : hook.plugin === owner
        ? `${owner} ran the hook ${hook.name}, but the API ${owner} runs with defines no such hook`
        : `${owner} ran the hook ${hook.name}; only ${hook.plugin} runs the hooks of ${hook.plugin}`,
  );

const tooEarly = (owner: PluginName, hook: HookDef<unknown>) =>
  new Error(
    `${owner} ran the hook ${hook.name} before every plugin was set up, while its handlers are not known yet; run hooks from a handler, or from work a ${KernelApi.hooks.started.name} handler starts`,
  );

export const hooksFor = (
  owner: HookOwner,
  registry: HookRegistry,
  lingering: FiberSet.FiberSet<unknown, unknown>,
  current: Call | undefined,
): Context.Context<Hooks> =>
  Context.make(
    Hooks,
    Hooks.of({
      on: (hook, handler, options) =>
        registry.register({
          owner: owner.name,
          hook: hook.name,
          // Uses is compile-time only, and Hooks.on admits Kernel only where the services carry it.
          handler: handler as Registration["handler"],
          options: options ?? {},
          services: owner.services,
        }),
      run: <A>(hook: HookDef<A>, value: A) =>
        Effect.suspend(() => {
          const own = Object.values(owner.hooks).find(({ name }) => name === hook.name);
          if (own === undefined) return Effect.die(notOwn(owner.name, hook));
          if (!registry.isOrdered()) return Effect.die(tooEarly(owner.name, hook));
          // Plugin.api typed this schema as the hook's value; HookDef<unknown> only erases that.
          const schema = own.value as Schema.Codec<A, unknown>;
          return runHook(
            { lingering, under: current, check: checkedBy(schema) },
            registry.handlers(hook.name),
            value,
          );
        }),
    }),
  );
