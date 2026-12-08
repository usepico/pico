import * as EffectContext from "effect/Context";
import type * as Effect from "effect/Effect";
import type { HandlerServices } from "./handler-services.ts";
import type { Uses } from "./uses.ts";

interface LifecycleShape {
  readonly afterStartup: <R extends HandlerServices | Uses<string>>(
    work: Effect.Effect<void, unknown, R>,
  ) => Effect.Effect<void>;
}

export class Lifecycle extends EffectContext.Service<Lifecycle, LifecycleShape>()(
  "@pico/kernel-api/Lifecycle",
) {
  static readonly afterStartup = <R extends HandlerServices | Uses<string> = never>(
    work: Effect.Effect<void, unknown, R>,
  ): Effect.Effect<void, never, Lifecycle | Exclude<R, HandlerServices>> =>
    Lifecycle.use((lifecycle) => lifecycle.afterStartup(work));
}
