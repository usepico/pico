import * as EffectContext from "effect/Context";
import type * as Duration from "effect/Duration";
import type * as Effect from "effect/Effect";
import * as Formatter from "effect/Formatter";
import * as Schema from "effect/Schema";
import type { HandlerServices } from "./handler-services.ts";
import type { Kernel } from "./kernel.ts";
import { HookName, type Invalid, type kernelName, PluginName } from "./names.ts";
import type { Uses } from "./uses.ts";

export const Stage = { order: ["init", "extend", "filter", "final"] } as const;

export type Stage = (typeof Stage.order)[number];

export interface HandlerOptions {
  readonly stage: Stage;
  readonly timeout?: Duration.Duration;
}

type HandlerNeeds = HandlerServices | Kernel | Uses<string>;
type Registered<R> =
  | Exclude<R, HandlerServices | Kernel>
  | (Kernel extends R ? Uses<typeof kernelName & PluginName> : never);

export interface RunOptions {
  readonly plugins: "all" | ReadonlyArray<PluginName>;
}

export type OnFailure = "skip" | "fail";

export interface HookDef<A, Name extends string = string, F extends OnFailure = OnFailure> {
  readonly name: Name;
  readonly plugin: PluginName;
  readonly description: string;
  readonly value: Schema.Codec<A, unknown>;
  readonly onFailure: F;
}

export interface UnboundHook<A, F extends OnFailure = OnFailure> {
  readonly description: string;
  readonly value: Schema.Codec<A, unknown>;
  readonly onFailure: F;
}

type HookSpec = UnboundHook<unknown>;
type MemberKeys<T> = T extends unknown ? keyof T : never;

type FieldCheck<S> = {
  readonly [K in Exclude<MemberKeys<S>, keyof HookSpec>]?: Invalid<"not a field of a hook spec">;
};

const policies: ReadonlyArray<OnFailure> = ["skip", "fail"];

export const Hook = {
  define: <const S extends HookSpec>(
    spec: S & FieldCheck<S>,
  ): UnboundHook<S["value"]["Type"], S["onFailure"]> => {
    if (!policies.includes(spec.onFailure)) {
      const has =
        spec.onFailure === undefined
          ? "no onFailure"
          : `onFailure: ${Formatter.format(spec.onFailure)}`;
      throw new Error(`a hook spec must have onFailure: "skip" or "fail", but this one has ${has}`);
    }
    return { description: spec.description, value: spec.value, onFailure: spec.onFailure };
  },
};

export class HookFailed extends Schema.TaggedError<HookFailed, { readonly brand: unique symbol }>()(
  "HookFailed",
  { hook: HookName, plugin: PluginName, message: Schema.String },
) {}

type RunError<F extends OnFailure> = F extends "fail" ? HookFailed : never;

interface HooksShape {
  readonly run: <A, F extends OnFailure>(
    hook: HookDef<A, string, F>,
    value: A,
    options: RunOptions,
  ) => Effect.Effect<A, RunError<F>>;
  readonly on: <A, R extends HandlerNeeds>(
    hook: HookDef<A>,
    handler: (value: A) => Effect.Effect<A, unknown, R>,
    options: HandlerOptions,
  ) => Effect.Effect<void, never, Registered<R>>;
}

export class Hooks extends EffectContext.Service<Hooks, HooksShape>()("@usepico/kernel-api/Hooks") {
  // Only the plugin that defines the hook runs it. `plugins` names whose handlers run, or "all" for
  // every plugin that is on; a plugin that is not on adds nothing.
  static readonly run = <A, F extends OnFailure>(
    hook: HookDef<A, string, F>,
    value: A,
    options: RunOptions,
  ) => Hooks.use((hooks) => hooks.run(hook, value, options));
  // Call it in setup. A handler that fails or throws, runs past its timeout or returns a value the
  // hook's schema rejects is skipped when the hook has onFailure "skip", and stops the hook with
  // HookFailed when it has "fail".
  static readonly on = <A, R extends HandlerNeeds>(
    hook: HookDef<A>,
    handler: (value: A) => Effect.Effect<A, unknown, R>,
    options: HandlerOptions,
  ) => Hooks.use((hooks) => hooks.on(hook, handler, options));
}
