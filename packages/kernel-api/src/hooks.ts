import * as EffectContext from "effect/Context";
import type * as Duration from "effect/Duration";
import type * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";
import type { HandlerServices } from "./handler-services.ts";
import type { kernelId, PluginId } from "./ids.ts";
import type { Kernel } from "./kernel.ts";
import type { Invalid } from "./names.ts";
import type { Uses } from "./uses.ts";

export interface HandlerOptions {
  readonly before?: ReadonlyArray<PluginId> | "*";
  readonly after?: ReadonlyArray<PluginId> | "*";
  readonly timeout?: Duration.Duration;
}

type HandlerNeeds = HandlerServices | Kernel | Uses<string>;
type Registered<R> =
  | Exclude<R, HandlerServices | Kernel>
  | (Kernel extends R ? Uses<typeof kernelId & PluginId> : never);

export interface HookDef<A, Name extends string = string> {
  readonly name: Name;
  readonly plugin: PluginId;
  readonly description: string;
  readonly value: Schema.Codec<A, unknown>;
}

export interface UnboundHook<A> {
  readonly description: string;
  readonly value: Schema.Codec<A, unknown>;
}

type HookSpec = UnboundHook<unknown>;
type MemberKeys<T> = T extends unknown ? keyof T : never;

type FieldCheck<S> = {
  readonly [K in Exclude<MemberKeys<S>, keyof HookSpec>]?: Invalid<"not a field of a hook spec">;
};

export const Hook = {
  define: <const S extends HookSpec>(spec: S & FieldCheck<S>): UnboundHook<S["value"]["Type"]> => ({
    description: spec.description,
    value: spec.value,
  }),
};

interface HooksShape {
  readonly run: <A>(hook: HookDef<A>, value: A) => Effect.Effect<A>;
  readonly on: <A, R extends HandlerNeeds>(
    hook: HookDef<A>,
    handler: (value: A) => Effect.Effect<A, unknown, R>,
    options?: HandlerOptions,
  ) => Effect.Effect<void, never, Registered<R>>;
}

export class Hooks extends EffectContext.Service<Hooks, HooksShape>()("@pico/kernel-api/Hooks") {
  static readonly run = <A>(hook: HookDef<A>, value: A) =>
    Hooks.use((hooks) => hooks.run(hook, value));
  static readonly on = <A, R extends HandlerNeeds>(
    hook: HookDef<A>,
    handler: (value: A) => Effect.Effect<A, unknown, R>,
    options?: HandlerOptions,
  ) => Hooks.use((hooks) => hooks.on(hook, handler, options));
}
