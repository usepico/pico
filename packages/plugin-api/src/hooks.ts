import * as EffectContext from "effect/Context";
import type * as Duration from "effect/Duration";
import type * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";
import type { Call, CallOptions, Caller } from "./call.ts";
import type { Json } from "./content.ts";
import type { Context } from "./context.ts";
import type { Entry } from "./entry.ts";
import type { ActionName, CallId, PluginId, SessionId } from "./ids.ts";
import type { Rule } from "./rule.ts";
import type { HandlerServices } from "./services.ts";

export interface ContextHook {
  readonly init: (context: Context) => Effect.Effect<Context, unknown, HandlerServices>;
  readonly entry: (
    context: Context,
    entry: Entry,
  ) => Effect.Effect<Context, unknown, HandlerServices>;
}

export interface HandlerOptions {
  readonly before?: ReadonlyArray<PluginId> | "*";
  readonly after?: ReadonlyArray<PluginId> | "*";
  readonly timeout?: Duration.Duration;
}

export interface CallFacts {
  readonly action: ActionName;
  readonly plugin: PluginId;
  readonly kind: "query" | "command";
  readonly by: Caller;
  readonly root: Caller;
  readonly parent?: CallId;
  readonly session?: SessionId;
  readonly input: Json;
}

export type Decision =
  | { readonly _tag: "Continue"; readonly input: Json }
  | { readonly _tag: "Block"; readonly message: string };

export const Decision = {
  continue: (input: Json): Decision => ({ _tag: "Continue", input }),
  block: (message: string): Decision => ({ _tag: "Block", message }),
};

export type ActionCallHandler = (
  call: Call,
  input: Json,
) => Effect.Effect<Decision, unknown, HandlerServices>;

export interface HookDef<A, Name extends string = string> {
  readonly name: Name;
  readonly plugin: PluginId;
  readonly schema: Schema.Codec<A, unknown>;
}

export interface UnboundHook<A> {
  readonly schema: Schema.Codec<A, unknown>;
}

export const Hook = {
  define: <A>(schema: Schema.Codec<A, unknown>): UnboundHook<A> => ({ schema }),
};

interface HooksShape {
  readonly context: (hook: ContextHook, options?: HandlerOptions) => Effect.Effect<void>;
  readonly actionCall: {
    readonly on: (
      rule: Rule,
      handler: ActionCallHandler,
      options?: HandlerOptions,
    ) => Effect.Effect<void>;
  };
  readonly run: <A>(hook: HookDef<A>, value: A, options?: CallOptions) => Effect.Effect<A>;
  readonly on: <A>(
    hook: HookDef<A>,
    handler: (value: A) => Effect.Effect<A, unknown, HandlerServices>,
    options?: HandlerOptions,
  ) => Effect.Effect<void>;
}

// Context.Service's static context(service) helper would clash with the Hooks.context accessor.
const HooksService: Omit<
  EffectContext.ServiceClass<Hooks, "@pico/plugin-api/Hooks", HooksShape>,
  "context"
> &
  (new (_: never) => EffectContext.ServiceClass.Shape<"@pico/plugin-api/Hooks", HooksShape>) =
  EffectContext.Service<Hooks, HooksShape>()("@pico/plugin-api/Hooks");

export class Hooks extends HooksService {
  static readonly context = (hook: ContextHook, options?: HandlerOptions) =>
    Hooks.use((hooks) => hooks.context(hook, options));
  static readonly actionCall = {
    on: (rule: Rule, handler: ActionCallHandler, options?: HandlerOptions) =>
      Hooks.use((hooks) => hooks.actionCall.on(rule, handler, options)),
  };
  static readonly run = <A>(hook: HookDef<A>, value: A, options?: CallOptions) =>
    Hooks.use((hooks) => hooks.run(hook, value, options));
  static readonly on = <A>(
    hook: HookDef<A>,
    handler: (value: A) => Effect.Effect<A, unknown, HandlerServices>,
    options?: HandlerOptions,
  ) => Hooks.use((hooks) => hooks.on(hook, handler, options));
}
