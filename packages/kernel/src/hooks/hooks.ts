import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Formatter from "effect/Formatter";
import type * as FiberSet from "effect/FiberSet";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import {
  type Call,
  type HandlerServices,
  type HookDef,
  HookFailed,
  Hooks,
  KernelApi,
  type OnFailure,
  type PluginName,
  type RunOptions,
} from "@usepico/kernel-api";
import { issueOf } from "../failure.ts";
import type { HookRegistry, Registration } from "./hook-registry.ts";
import { type Broken, causeOf, runHook, why } from "./run-hook.ts";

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

const otherPolicy = (owner: PluginName, hook: HookDef<unknown>, own: HookDef<unknown>) =>
  new Error(
    `${owner} ran the hook ${hook.name} with onFailure: ${Formatter.format(hook.onFailure)}, but the API ${owner} runs with declares onFailure: ${Formatter.format(own.onFailure)}`,
  );

const tooEarly = (owner: PluginName, hook: HookDef<unknown>) =>
  new Error(
    `${owner} ran the hook ${hook.name} before every plugin was set up, while its handlers are not known yet; run hooks from a handler, or from work a ${KernelApi.hooks.started.name} handler starts`,
  );

const failedBy = (hook: HookDef<unknown>, { registration, ran }: Broken) =>
  Effect.as(
    Effect.logWarning(
      `the ${hook.name} handler of ${registration.owner} failed; the hook stops and fails`,
      causeOf(ran),
    ).pipe(Effect.annotateLogs({ plugin: registration.owner })),
    new HookFailed({
      hook: HookFailed.fields.hook.make(hook.name),
      plugin: registration.owner,
      message: `the hook ${hook.name} failed, because the handler of ${registration.owner} ${why(ran)}`,
    }),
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
          options,
          services: owner.services,
        }),
      run: <A, F extends OnFailure>(
        hook: HookDef<A, string, F>,
        value: A,
        { plugins }: RunOptions,
      ) =>
        // own declares the policy F names; comparing own.onFailure narrows the value, not F.
        Effect.suspend(() => {
          const own = Object.values(owner.hooks).find(({ name }) => name === hook.name);
          if (own === undefined) return Effect.die(notOwn(owner.name, hook));
          if (own.onFailure !== hook.onFailure)
            return Effect.die(otherPolicy(owner.name, hook, own));
          if (!registry.isOrdered()) return Effect.die(tooEarly(owner.name, hook));
          // Plugin.api typed this schema as the hook's value; HookDef<unknown> only erases that.
          const schema = own.value as Schema.Codec<A, unknown>;
          return runHook(
            { lingering, under: current, check: checkedBy(schema), onFailure: own.onFailure },
            registry
              .handlers(hook.name)
              .filter(({ owner }) => plugins === "all" || plugins.includes(owner)),
            value,
          ).pipe(Effect.catch((broken) => Effect.flip(failedBy(own, broken))));
        }) as Effect.Effect<A, F extends "fail" ? HookFailed : never>,
    }),
  );
