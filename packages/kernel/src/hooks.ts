import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as FiberSet from "effect/FiberSet";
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

export const checkedBy =
  <A>(schema: Schema.Codec<A, unknown>) =>
  (value: unknown): Effect.Effect<A, string> =>
    Effect.mapError(Schema.decodeUnknownEffect(Schema.toType(schema))(value), issueOf);

const notOwn = (owner: PluginName, hook: HookDef<unknown>) =>
  new Error(
    hook.plugin === KernelApi.name
      ? `${owner} ran the hook ${hook.name}; only the kernel runs the hooks of ${KernelApi.name}`
      : hook.plugin === owner
        ? `${owner} ran the hook ${hook.name}, but the API ${owner} runs with defines no such hook`
        : `${owner} ran the hook ${hook.name}; only ${hook.plugin} runs the hooks of ${hook.plugin}`,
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
