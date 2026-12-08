import * as EffectContext from "effect/Context";
import type * as Duration from "effect/Duration";
import type * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";
import type { Call } from "./call.ts";
import type { HandlerServices } from "./handler-services.ts";
import type { PluginId } from "./ids.ts";
import type { Uses } from "./uses.ts";

export interface HandlerOptions {
  readonly before?: ReadonlyArray<PluginId> | "*";
  readonly after?: ReadonlyArray<PluginId> | "*";
  readonly timeout?: Duration.Duration;
}

export type Decision =
  | { readonly _tag: "Continue"; readonly input: Schema.Json }
  | { readonly _tag: "Block"; readonly message: string };

export const Decision = {
  continue: (input: Schema.Json): Decision => ({ _tag: "Continue", input }),
  block: (message: string): Decision => ({ _tag: "Block", message }),
};

export type ActionCallHandler<R extends Uses<string> = never> = (
  call: Call,
  input: Schema.Json,
) => Effect.Effect<Decision, unknown, HandlerServices | R>;

type HandlerNeeds = HandlerServices | Uses<string>;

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
  readonly actionCall: {
    readonly on: <R extends HandlerNeeds>(
      handler: (call: Call, input: Schema.Json) => Effect.Effect<Decision, unknown, R>,
      options?: HandlerOptions,
    ) => Effect.Effect<void>;
  };
  readonly run: <A>(hook: HookDef<A>, value: A) => Effect.Effect<A>;
  readonly on: <A, R extends HandlerNeeds>(
    hook: HookDef<A>,
    handler: (value: A) => Effect.Effect<A, unknown, R>,
    options?: HandlerOptions,
  ) => Effect.Effect<void>;
}

export class Hooks extends EffectContext.Service<Hooks, HooksShape>()("@pico/kernel-api/Hooks") {
  static readonly actionCall = {
    on: <R extends HandlerNeeds = never>(
      handler: (call: Call, input: Schema.Json) => Effect.Effect<Decision, unknown, R>,
      options?: HandlerOptions,
    ): Effect.Effect<void, never, Hooks | Exclude<R, HandlerServices>> =>
      Hooks.use((hooks) => hooks.actionCall.on(handler, options)),
  };
  static readonly run = <A>(hook: HookDef<A>, value: A) =>
    Hooks.use((hooks) => hooks.run(hook, value));
  static readonly on = <A, R extends HandlerNeeds = never>(
    hook: HookDef<A>,
    handler: (value: A) => Effect.Effect<A, unknown, R>,
    options?: HandlerOptions,
  ): Effect.Effect<void, never, Hooks | Exclude<R, HandlerServices>> =>
    Hooks.use((hooks) => hooks.on(hook, handler, options));
}
